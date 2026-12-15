# Fixed helper sent through an SSH exec channel; user paths arrive only as JSON stdin.
import calendar, ctypes, datetime, errno, json, os, pathlib, shutil, stat, sys, tarfile, tempfile, threading, zipfile, zlib

def safe_name(name):
    if not name or len(name)>4096 or "\\" in name or "\x00" in name or "\ufffd" in name:
        raise ValueError("invalid archive name")
    p=pathlib.PurePosixPath(name)
    if p.is_absolute() or any(x in ("..",) or ":" in x for x in p.parts):
        raise ValueError("unsafe archive path")
    name.encode("utf-8", "strict")
    return str(p)

def commit(source, target):
    libc=ctypes.CDLL(None,use_errno=True)
    rename=getattr(libc,"renameat2",None)
    if rename is None: raise ValueError("Linux renameat2 is required")
    rename.argtypes=[ctypes.c_int,ctypes.c_char_p,ctypes.c_int,ctypes.c_char_p,ctypes.c_uint]
    rename.restype=ctypes.c_int
    if rename(-100,os.fsencode(source),-100,os.fsencode(target),1)!=0:
        raise OSError(ctypes.get_errno(),"cannot commit archive without overwriting")

def run(request):
    paths=request["paths"]
    if not paths or len(paths)>1000: raise ValueError("select 1-1000 items")
    target=os.path.join(os.path.realpath(os.path.dirname(request["target"])),os.path.basename(request["target"]))
    if os.path.basename(target) in ("", ".", "..") or os.path.lexists(target): raise ValueError("target exists or invalid")
    limit=request.get("limitMb",2048)*1024*1024
    if not 1024*1024<=limit<=16*1024**3: raise ValueError("size limit must be 1-16384 MiB")
    stage=tempfile.mkdtemp(prefix=".dachsterm-archive-",dir=os.path.dirname(target))
    os.chmod(stage,0o700)
    total=0
    try:
        if request["operation"]=="compress":
            nodes=[];names=set()
            for root in paths:
                root=os.path.abspath(root)
                if root=="/":raise ValueError("cannot archive root")
                queue=[(root,safe_name(os.path.basename(root)))]
                while queue:
                    path,name=queue.pop();info=os.lstat(path)
                    if not (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)):raise ValueError("links and special files are not supported")
                    if name in names:raise ValueError("duplicate source names")
                    names.add(name);nodes.append((path,name,info))
                    total+=info.st_size if stat.S_ISREG(info.st_mode) else 0
                    if len(nodes)>20000 or total>limit:raise ValueError("archive size or item limit exceeded")
                    if stat.S_ISDIR(info.st_mode):
                        if os.path.commonpath([path,stage])==path:raise ValueError("archive target is inside its source")
                        queue.extend((entry.path,safe_name(name+"/"+entry.name)) for entry in os.scandir(path))
            artifact=os.path.join(stage,"archive")
            fmt=request.get("format","zip")
            if fmt=="zip":
                with zipfile.ZipFile(artifact,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=6,strict_timestamps=False) as archive:
                    for path,name,before in nodes:
                        after=os.lstat(path)
                        if (after.st_ino,after.st_mode,after.st_size,after.st_mtime_ns)!=(before.st_ino,before.st_mode,before.st_size,before.st_mtime_ns):raise ValueError("source changed")
                        archive.write(path,name)
            elif fmt in ("tar","tar.gz"):
                with tarfile.open(artifact,"x:gz" if fmt=="tar.gz" else "x:",format=tarfile.PAX_FORMAT,dereference=False) as archive:
                    for path,name,before in nodes:
                        after=os.lstat(path)
                        if (after.st_ino,after.st_mode,after.st_size,after.st_mtime_ns)!=(before.st_ino,before.st_mode,before.st_size,before.st_mtime_ns):raise ValueError("source changed")
                        archive.add(path,arcname=name,recursive=False)
            else:raise ValueError("unsupported compression format")
            os.chmod(artifact,0o600)
            commit(artifact,target)
        elif request["operation"]=="extract":
            if len(paths)!=1:raise ValueError("select one archive")
            artifact=os.path.join(stage,"contents");os.mkdir(artifact,0o700)
            source=paths[0];is_zip=zipfile.is_zipfile(source)
            encoding=request.get("encoding","auto")
            if encoding not in ("auto","cp437","cp949","cp932","gbk","big5"):raise ValueError("unsupported filename encoding")
            if is_zip:
                if encoding!="auto" and sys.version_info<(3,11):raise ValueError("filename encoding requires Python 3.11+")
                archive=zipfile.ZipFile(source,"r",**({"metadata_encoding":encoding} if encoding!="auto" else {}))
                members=archive.infolist()
            else:
                archive=tarfile.open(source,"r:*");members=[]
                for member in archive:
                    members.append(member)
                    if len(members)>20000:raise ValueError("too many archive entries")
            with archive:
                if len(members)>20000:raise ValueError("too many archive entries")
                entries=[];seen=set()
                for member in members:
                    name=safe_name(member.filename if is_zip else member.name)
                    if name==".":continue
                    directory=member.is_dir() if is_zip else member.isdir()
                    size=member.file_size if is_zip else member.size
                    mode=(member.external_attr>>16) if is_zip else member.mode
                    if (is_zip and stat.S_IFMT(mode) not in (0,stat.S_IFDIR,stat.S_IFREG)) or (not is_zip and not (member.isdir() or member.isreg())):
                        raise ValueError("archive links and special entries are rejected")
                    if name in seen:raise ValueError("duplicate archive entry")
                    seen.add(name);total+=size
                    if size<0 or total>limit:raise ValueError("expanded archive exceeds size limit")
                    entries.append((member,name,directory,size,mode))
                written=0;directories=[]
                for member,name,directory,size,mode in entries:
                    path=os.path.join(artifact,*pathlib.PurePosixPath(name).parts)
                    if directory:
                        os.makedirs(path,mode=0o700,exist_ok=True);directories.append((path,mode))
                    else:
                        os.makedirs(os.path.dirname(path),mode=0o700,exist_ok=True)
                        reader=archive.open(member) if is_zip else archive.extractfile(member)
                        count=0
                        with reader,open(path,"xb") as output:
                            while True:
                                chunk=reader.read(65536)
                                if not chunk:break
                                count+=len(chunk);written+=len(chunk)
                                if count>size or written>limit:raise ValueError("expanded archive exceeds size limit")
                                output.write(chunk)
                        if count!=size:raise ValueError("archive member size mismatch")
                        os.chmod(path,(mode&0o777) or 0o600)
                for path,mode in sorted(directories,key=lambda item:len(item[0]),reverse=True):os.chmod(path,(mode&0o777) or 0o700)
            commit(artifact,target)
        else:raise ValueError("unsupported archive operation")
        return {"ok":True,"target":target}
    finally:
        # The only recursive cleanup target is our mkdtemp child, never a request path.
        if os.path.dirname(stage)==os.path.dirname(target) and os.path.basename(stage).startswith(".dachsterm-archive-"):
            shutil.rmtree(stage)

# Looking inside an archive for a file tab (`archive_view/remote.rs`). Nothing here writes a file.
# Output: the marker line, then one JSON object per line; a read's bytes follow its "entry" line.
class Refusal(Exception): pass

def emit(value):
    sys.stdout.buffer.write(json.dumps(value,ensure_ascii=True,separators=(",",":")).encode("ascii")+b"\n");sys.stdout.buffer.flush()

def leave_on_hangup():
    # The app keeps stdin open while it waits and closes the channel to stop. A long read that
    # prints nothing would otherwise run on. Read from the descriptor: a thread blocked inside
    # sys.stdin would hold its lock when the interpreter exits.
    try:
        while os.read(0,4096):pass
    finally:os._exit(3)

def zip_name(info):
    # zipfile reads a name without the UTF-8 flag as CP437. Its bytes decide instead: UTF-8 as
    # macOS and Info-ZIP write it, else CP949 as Korean Windows does, else CP437 after all.
    name=info.orig_filename
    if info.flag_bits&0x800:return name
    try:raw=name.encode("cp437")
    except UnicodeEncodeError:return name
    for encoding in ("utf-8","cp949"):
        try:return raw.decode(encoding)
        except UnicodeDecodeError:pass
    return name

def zip_time(info):
    # The packer's clock read as UTC; the window shows it without converting.
    try:
        year,month,day,hour,minute,second=info.date_time
        if second>60:return None
        moment=(year,month,day,hour,minute,min(second,59))
        datetime.datetime(*moment)
        return calendar.timegm(moment)
    except (ValueError,OverflowError):return None

def view_row(stored,kind,size,modified):
    # [name, kind, size, modified]. A name that is no path inside the archive is only shown.
    try:name=safe_name(stored)
    except ValueError:return [stored.encode("utf-8","surrogateescape").decode("utf-8","replace")[:300],"unsafe",0,modified]
    if name==".":return None
    return [name,kind,size if kind=="file" else 0,modified]

def zip_row(info):
    kind={stat.S_IFDIR:"directory",stat.S_IFLNK:"link",0:"file",stat.S_IFREG:"file"}.get(stat.S_IFMT(info.external_attr>>16),"special")
    if kind=="file" and info.orig_filename.endswith("/"):kind="directory"
    row=view_row(zip_name(info),kind,info.file_size,zip_time(info))
    # macOS keeps resource forks there; never something the user packed.
    if row and row[1]!="unsafe" and (row[0]=="__MACOSX" or row[0].startswith("__MACOSX/")):return None
    return row

def tar_row(member):
    kind="directory" if member.isdir() else "link" if member.issym() or member.islnk() else "file" if member.isreg() else "special"
    if kind=="file" and member.name.endswith("/"):kind="directory"
    return view_row(member.name,kind,member.size,int(member.mtime))

def view_open(path):
    # The first bytes decide, as in the app: bz2 and xz tars are not looked into.
    with open(path,"rb") as probe:head=probe.read(4)
    if head in (b"PK\x03\x04",b"PK\x05\x06"):return zipfile.ZipFile(path,"r"),True
    return tarfile.open(path,"r:gz" if head[:2]==b"\x1f\x8b" else "r:"),False

def view_rows(archive,is_zip):
    # Every row a list shows, with its member. A path that comes twice keeps its first entry,
    # which is the one a read finds. A ZIP name stored twice letter for letter is first its later
    # entry, as unpacking would leave it, in the place of the earlier one.
    seen=set()
    if is_zip:
        stored={}
        for info in archive.infolist():stored[info.orig_filename]=info
    for member in (stored.values() if is_zip else archive):
        if is_zip and member.flag_bits&1:raise Refusal("encrypted")
        row=zip_row(member) if is_zip else tar_row(member)
        if row is None:continue
        if row[1]!="unsafe":
            if row[0] in seen:continue
            # macOS tar stores extended attributes in an AppleDouble file named ._<file>.
            if not is_zip and row[1]=="file" and row[0].rsplit("/",1)[-1].startswith("._") and archive.extractfile(member).read(4)==b"\x00\x05\x16\x07":continue
            seen.add(row[0])
        yield row,member

def view_list(request):
    archive,is_zip=view_open(request["path"])
    count=0;batch=[];truncated=False
    with archive:
        for row,_ in view_rows(archive,is_zip):
            if count>=request["limit"]:truncated=True;break
            count+=1;batch.append(row)
            if len(batch)>=500:emit({"t":"entries","entries":batch});batch=[]
    if batch:emit({"t":"entries","entries":batch})
    emit({"t":"done","truncated":truncated,"localTimes":is_zip})

def view_read(request):
    global streaming
    archive,is_zip=view_open(request["path"])
    with archive:
        for row,member in view_rows(archive,is_zip):
            if row[1]=="unsafe" or row[0]!=request["entry"]:continue
            if row[1]!="file":raise Refusal("notFile")
            reader=archive.open(member) if is_zip else archive.extractfile(member)
            emit({"t":"entry","size":row[2],"modified":row[3]})
            streaming=True;left=request["limit"]
            with reader:
                while left>0:
                    chunk=reader.read(min(65536,left))
                    if not chunk:break
                    sys.stdout.buffer.write(chunk);left-=len(chunk)
            sys.stdout.buffer.flush()
            return
    raise Refusal("missing")

streaming=False
def view(request):
    threading.Thread(target=leave_on_hangup,daemon=True).start()
    sys.stdout.buffer.write(sys.argv[2].encode("ascii")+b"\n");sys.stdout.buffer.flush()
    code=0
    try:(view_list if request["operation"]=="list" else view_read)(request)
    except Exception as error:
        code=1
        # Once an entry's bytes have begun, a short stream is the only way left to say it failed.
        if not streaming:
            reason=str(error) if isinstance(error,Refusal) else "noPath" if isinstance(error,FileNotFoundError) else "denied" if isinstance(error,PermissionError) else "method" if isinstance(error,NotImplementedError) else "damaged"
            emit({"t":"failed","error":reason})
    try:sys.stdout.buffer.flush()
    finally:os._exit(code)

try:
    request=json.loads(sys.stdin.buffer.readline(16*1024*1024))
    if request.get("operation") in ("list","read"):view(request)
    print(json.dumps(run(request),ensure_ascii=True))
except Exception as error:
    print(json.dumps({"ok":False,"error":str(error)[:1000]},ensure_ascii=True));sys.exit(1)

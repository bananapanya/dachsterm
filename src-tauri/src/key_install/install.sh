# authorized_keys installer (readable form). Each non-comment line is joined with a
# single space into one line, so every line must end in a way that stays valid sh
# when joined: after ';', '{', 'then', 'do', 'else', '|', '||', '&&' or an awk
# program fragment inside single quotes. No '!' and no newline-dependent syntax.
# Exit: 0 added, 10 present, 11 present with options, 20 bad input,
#       21 unsupported server, 22 refused target, 23 write failure.
umask 077;
LC_ALL=C; export LC_ALL;
case "$(uname -s 2>/dev/null)" in ""|CYGWIN*|MINGW*|MSYS*|Windows*) echo "DT_RESULT unsupported_os"; exit 21;; esac;
command -v awk >/dev/null 2>&1 || { echo "DT_RESULT no_awk"; exit 21; };
{ [ -n "${HOME:-}" ] && cd "$HOME"; } || { echo "DT_RESULT no_home"; exit 22; };
T='^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh[.]com|sk-ecdsa-sha2-nistp256@openssh[.]com)$';
key=$(awk -v T="$T" '
 { n++; line = $0 }
 END {
  split(line, f, " ");
  ok = (n == 1 && length(line) <= 8192 && line ~ /^[^ ]+ [^ ]+( |$)/ && (line ~ /[[:cntrl:]]/) == 0);
  ok = (ok && f[1] ~ T && f[2] ~ /^AAAA[A-Za-z0-9+\/]+=*$/ && length(f[2]) % 4 == 0);
  if (ok) print line; else exit 1
 }') || { echo "DT_RESULT bad_input"; exit 20; };
kt=${key%% *}; rest=${key#* }; kb=${rest%% *};
wr() { ls -ldL "$1" 2>/dev/null | awk '{ m = $1; if (substr(m, 6, 1) == "w" || substr(m, 9, 1) == "w") print "y" }'; };
[ -n "$(wr .)" ] && echo "DT_WARN home_writable";
d=.ssh; f=.ssh/authorized_keys;
if [ -d "$d" ]; then
 [ -n "$(wr "$d")" ] && echo "DT_WARN ssh_dir_writable";
elif [ -e "$d" ] || [ -L "$d" ]; then
 echo "DT_RESULT ssh_dir_not_dir"; exit 22;
else
 mkdir "$d" && chmod 700 "$d" || { echo "DT_RESULT mkdir_failed"; exit 23; };
fi;
if [ -L "$f" ]; then echo "DT_RESULT keys_symlink"; exit 22; fi;
if [ -e "$f" ]; then
 [ -f "$f" ] || { echo "DT_RESULT keys_not_file"; exit 22; };
 [ -r "$f" ] || { echo "DT_RESULT keys_unreadable"; exit 23; };
 found=$(awk -v t="$kt" -v b="$kb" -v T="$T" '
  BEGIN { bs = sprintf("%c", 92); found = 0 }
  {
   s = $0; sub(/\r$/, "", s); sub(/^[ \t]+/, "", s);
   if (s == "" || substr(s, 1, 1) == "#") next;
   split(s, g, " "); opts = 0;
   if (g[1] ~ T) opts = 0; else {
    q = 0; L = length(s);
    for (i = 1; i <= L; i++) {
     c = substr(s, i, 1);
     if (q) { if (c == bs) i++; else if (c == "\"") q = 0 }
     else if (c == "\"") q = 1;
     else if (c == " " || c == "\t") break
    }
    s = substr(s, i); split(s, g, " "); opts = 1
   }
   if (g[1] == t && g[2] == b) { if (opts == 0) { found = 1; exit } found = 2 }
  }
  END { print found }' "$f") || { echo "DT_RESULT keys_unreadable"; exit 23; };
 [ "$found" = 1 ] && { echo "DT_RESULT present"; exit 10; };
 [ "$found" = 2 ] && { echo "DT_RESULT present_with_options"; exit 11; };
 [ -w "$f" ] || { echo "DT_RESULT keys_not_writable"; exit 23; };
 if [ -s "$f" ] && [ -n "$(tail -c 1 "$f")" ]; then p='\n%s\n'; else p='%s\n'; fi;
else
 p='%s\n';
fi;
printf "$p" "$key" >> "$f" || { echo "DT_RESULT write_failed"; exit 23; };
chmod 600 "$f" 2>/dev/null || echo "DT_WARN chmod_failed";
if command -v restorecon >/dev/null 2>&1; then restorecon -F "$d" "$f" >/dev/null 2>&1; fi;
echo "DT_RESULT added"; exit 0

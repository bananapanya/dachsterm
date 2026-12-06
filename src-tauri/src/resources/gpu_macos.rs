//! macOS: each process that draws with the GPU opens a user client on the accelerator, and the
//! client's `AppUsage` records the GPU time the process has used, in nanoseconds. Its
//! `IOUserClientCreator` names the process (`pid 1234, name`). The busy share is the time used
//! between two readings over the time between them. The GPU shares memory with the system, so no
//! per-process GPU memory is read.
use super::{ProcessGpu, Reading};
use std::collections::HashMap;
use std::ffi::{c_char, c_void};
use std::time::Instant;

type CFTypeRef = *const c_void;
type IoObject = u32;

#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    fn IOServiceMatching(name: *const c_char) -> *mut c_void;
    fn IOServiceGetMatchingServices(main: u32, matching: *mut c_void, found: *mut IoObject) -> i32;
    fn IOIteratorNext(iterator: IoObject) -> IoObject;
    fn IOObjectRelease(object: IoObject) -> i32;
    fn IORegistryEntryGetChildIterator(
        entry: IoObject,
        plane: *const c_char,
        iterator: *mut IoObject,
    ) -> i32;
    fn IORegistryEntryCreateCFProperty(
        entry: IoObject,
        key: CFTypeRef,
        allocator: CFTypeRef,
        options: u32,
    ) -> CFTypeRef;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFStringCreateWithCString(alloc: CFTypeRef, text: *const c_char, encoding: u32)
    -> CFTypeRef;
    fn CFRelease(object: CFTypeRef);
    fn CFGetTypeID(object: CFTypeRef) -> usize;
    fn CFStringGetTypeID() -> usize;
    fn CFArrayGetTypeID() -> usize;
    fn CFDictionaryGetTypeID() -> usize;
    fn CFNumberGetTypeID() -> usize;
    fn CFStringGetCString(text: CFTypeRef, buffer: *mut c_char, size: isize, encoding: u32) -> u8;
    fn CFArrayGetCount(array: CFTypeRef) -> isize;
    fn CFArrayGetValueAtIndex(array: CFTypeRef, index: isize) -> CFTypeRef;
    fn CFDictionaryGetValue(dictionary: CFTypeRef, key: CFTypeRef) -> CFTypeRef;
    fn CFNumberGetValue(number: CFTypeRef, kind: isize, value: *mut c_void) -> u8;
}

const UTF8: u32 = 0x0800_0100;
const SINT64: isize = 4;

/// A CoreFoundation string made from a literal, released when dropped.
struct Key(CFTypeRef);
impl Key {
    fn new(text: &std::ffi::CStr) -> Option<Key> {
        // SAFETY: a NUL-terminated literal in UTF-8.
        let made = unsafe { CFStringCreateWithCString(std::ptr::null(), text.as_ptr(), UTF8) };
        if made.is_null() {
            None
        } else {
            Some(Key(made))
        }
    }
}
impl Drop for Key {
    fn drop(&mut self) {
        // SAFETY: created by this type and released once.
        unsafe { CFRelease(self.0) };
    }
}

/// `pid 1234, name`.
fn creator_pid(text: &str) -> Option<u32> {
    text.strip_prefix("pid ")?
        .split(',')
        .next()?
        .trim()
        .parse()
        .ok()
}

/// A property of a registry entry, released when dropped.
struct Property(CFTypeRef);
impl Property {
    fn of(entry: IoObject, key: &Key) -> Option<Property> {
        // SAFETY: the entry is a live registry object and the key a live string.
        let found = unsafe { IORegistryEntryCreateCFProperty(entry, key.0, std::ptr::null(), 0) };
        if found.is_null() {
            None
        } else {
            Some(Property(found))
        }
    }
    fn is(&self, kind: unsafe extern "C" fn() -> usize) -> bool {
        // SAFETY: the object is a live CoreFoundation object.
        unsafe { CFGetTypeID(self.0) == kind() }
    }
}
impl Drop for Property {
    fn drop(&mut self) {
        // SAFETY: the property was created for this owner and is released once.
        unsafe { CFRelease(self.0) };
    }
}

fn text(property: &Property) -> Option<String> {
    if !property.is(CFStringGetTypeID) {
        return None;
    }
    let mut buffer = [0 as c_char; 256];
    // SAFETY: the buffer's size is the one given; the result is NUL-terminated when it succeeds.
    let ok = unsafe { CFStringGetCString(property.0, buffer.as_mut_ptr(), 256, UTF8) } != 0;
    // SAFETY: as above.
    ok.then(|| {
        unsafe { std::ffi::CStr::from_ptr(buffer.as_ptr()) }
            .to_string_lossy()
            .into_owned()
    })
}

/// The GPU time in each record of an `AppUsage` array.
fn gpu_time(usage: &Property, key: &Key) -> u64 {
    if !usage.is(CFArrayGetTypeID) {
        return 0;
    }
    let mut total = 0u64;
    // SAFETY: the array is live for the loop; each value is checked for its type before use.
    unsafe {
        for i in 0..CFArrayGetCount(usage.0) {
            let record = CFArrayGetValueAtIndex(usage.0, i);
            if record.is_null() || CFGetTypeID(record) != CFDictionaryGetTypeID() {
                continue;
            }
            let number = CFDictionaryGetValue(record, key.0);
            if number.is_null() || CFGetTypeID(number) != CFNumberGetTypeID() {
                continue;
            }
            let mut value = 0i64;
            if CFNumberGetValue(number, SINT64, (&raw mut value).cast()) != 0 {
                total = total.saturating_add(value.max(0) as u64);
            }
        }
    }
    total
}

/// Every process's GPU time so far, summed over its clients on every accelerator.
fn times() -> Option<HashMap<u32, u64>> {
    let creator = Key::new(c"IOUserClientCreator")?;
    let usage = Key::new(c"AppUsage")?;
    let time = Key::new(c"accumulatedGPUTime")?;
    let mut found: HashMap<u32, u64> = HashMap::new();
    // SAFETY: every iterator and object taken here is released once; the matching dictionary is
    // consumed by `IOServiceGetMatchingServices`.
    unsafe {
        let matching = IOServiceMatching(c"IOAccelerator".as_ptr());
        if matching.is_null() {
            return None;
        }
        let mut services: IoObject = 0;
        if IOServiceGetMatchingServices(0, matching, &mut services) != 0 {
            return None;
        }
        loop {
            let service = IOIteratorNext(services);
            if service == 0 {
                break;
            }
            let mut clients: IoObject = 0;
            if IORegistryEntryGetChildIterator(service, c"IOService".as_ptr(), &mut clients) == 0 {
                loop {
                    let client = IOIteratorNext(clients);
                    if client == 0 {
                        break;
                    }
                    let pid = Property::of(client, &creator)
                        .and_then(|p| text(&p))
                        .and_then(|t| creator_pid(&t));
                    if let (Some(pid), Some(used)) = (pid, Property::of(client, &usage)) {
                        *found.entry(pid).or_default() += gpu_time(&used, &time);
                    }
                    IOObjectRelease(client);
                }
                IOObjectRelease(clients);
            }
            IOObjectRelease(service);
        }
        IOObjectRelease(services);
    }
    Some(found)
}

#[derive(Default)]
pub struct Reader {
    previous: Option<(Instant, HashMap<u32, u64>)>,
}

impl Reader {
    pub fn read(&mut self) -> Option<Reading> {
        let now = Instant::now();
        let current = times()?;
        let mut processes = HashMap::new();
        let busy_known = self.previous.is_some();
        if let Some((then, before)) = &self.previous {
            let elapsed = now.duration_since(*then).as_nanos().max(1) as f64;
            for (pid, used) in &current {
                let since = used.saturating_sub(before.get(pid).copied().unwrap_or(*used));
                if since > 0 {
                    processes.insert(
                        *pid,
                        ProcessGpu {
                            engines: vec![("gpu".into(), since as f64 / elapsed * 100.0)],
                            memory: None,
                        },
                    );
                }
            }
        }
        self.previous = Some((now, current));
        Some(Reading {
            busy_known,
            processes,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_registry_property_returns_none() {
        unsafe extern "C" {
            fn IORegistryGetRootEntry(main: u32) -> IoObject;
        }
        let key = Key::new(c"DachsTermMissingTestProperty").unwrap();
        // SAFETY: the root entry belongs to this caller and is released after the lookup.
        let entry = unsafe { IORegistryGetRootEntry(0) };
        assert_ne!(entry, 0);
        let property = Property::of(entry, &key);
        unsafe { IOObjectRelease(entry) };
        assert!(property.is_none());
    }

    #[test]
    fn reads_the_creator_process() {
        assert_eq!(creator_pid("pid 412, WindowServer"), Some(412));
        assert_eq!(creator_pid("pid 9"), Some(9));
        assert_eq!(creator_pid("kernel"), None);
    }

    #[test]
    fn reads_twice_without_failing() {
        let mut reader = Reader::default();
        if let Some(first) = reader.read() {
            assert!(!first.busy_known);
            assert!(reader.read().expect("second reading").busy_known);
        }
    }
}

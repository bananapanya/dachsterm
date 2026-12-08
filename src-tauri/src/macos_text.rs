//! macOS rewrites what is typed into a text field: straight quotes become curly ones, `--` a dash,
//! and words are corrected. The app's fields hold commands, options, JSON and names, which must
//! reach the server as typed.
use objc2::runtime::AnyObject;
use objc2_foundation::{NSDictionary, NSNumber, NSUserDefaults, ns_string};

/// Turns that off for this app. Must run before the first web view, which reads these settings
/// once. They are registered, not saved: nothing is written to the user's preferences.
pub fn keep_as_typed() {
    let off = NSNumber::new_bool(false);
    let off: &AnyObject = &off;
    let settings = NSDictionary::from_slices(
        &[
            ns_string!("WebAutomaticQuoteSubstitutionEnabled"),
            ns_string!("WebAutomaticDashSubstitutionEnabled"),
            ns_string!("WebAutomaticTextReplacementEnabled"),
            ns_string!("WebAutomaticSpellingCorrectionEnabled"),
        ],
        &[off; 4],
    );
    // SAFETY: every value is a number, which a property list may hold.
    unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&settings) };
}

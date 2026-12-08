/* ═══════════════════════════════════════════════════
   FIREBASE APP CHECK
   Proves that Firestore requests come from this website
   (via an invisible reCAPTCHA check, no puzzle for shoppers), so
   scripts using the public Firebase config can't read or write the
   database directly.

   Provider: Google Cloud Fraud Defense (reCAPTCHA Enterprise),
   score-based key "ChunkzCart" in the chunkz-store Cloud project.
   (Firebase no longer accepts new reCAPTCHA v3 sign-ups.)
   Free up to 10,000 checks a month; with no billing account Google
   simply stops answering past that, so check usage before enforcing.
   Token lifetime is set to 1 day in App Check to keep checks low.

   Rollout:
     1. Registered in Firebase → App Check (done 8 Dec 2026).
     2. Watch App Check → APIs → Cloud Firestore metrics for 1–2 weeks.
     3. Only when nearly all requests show as "verified", click
        Enforce for Cloud Firestore. Until then nothing is blocked.

   Each page loads firebase-app-check-compat.js and this file, then
   calls chunkzAppCheck() right after firebase.initializeApp().
═══════════════════════════════════════════════════ */
(function () {
  // Public site key: safe to publish. The secret key is not used by this setup.
  var RECAPTCHA_SITE_KEY = '6LeooEEuAAAAAN0WKzTX622Gv_YoHW1uU6Bcsgrj';

  window.chunkzAppCheck = function () {
    if (!RECAPTCHA_SITE_KEY) return;
    try {
      if (typeof firebase === 'undefined' || !firebase.appCheck || !firebase.appCheck.ReCaptchaEnterpriseProvider) return;
      // Local testing: prints a debug token in the console to register in the Firebase console.
      // (Never add localhost to the reCAPTCHA key's domains.)
      if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
        self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
      }
      firebase.appCheck().activate(
        new firebase.appCheck.ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
        true // keep the token refreshed
      );
      showRecaptchaNotice();
    } catch (e) {
      console.warn('[app-check] not activated:', e && e.message);
    }
  };

  // reCAPTCHA's terms allow hiding its floating badge only if this notice is visible
  // instead. Pages with a <footer> get the notice; others keep the badge.
  function showRecaptchaNotice() {
    var footer = document.querySelector('footer');
    if (!footer) return;
    var note = document.createElement('p');
    note.style.cssText = 'font-size:11px;opacity:.55;margin:10px 0 0;text-align:center;';
    note.innerHTML = 'This site is protected by reCAPTCHA and the Google '
      + '<a href="https://policies.google.com/privacy" target="_blank" rel="noopener" style="color:inherit">Privacy Policy</a> and '
      + '<a href="https://policies.google.com/terms" target="_blank" rel="noopener" style="color:inherit">Terms of Service</a> apply.';
    footer.appendChild(note);
    var style = document.createElement('style');
    style.textContent = '.grecaptcha-badge{visibility:hidden}';
    document.head.appendChild(style);
  }
})();

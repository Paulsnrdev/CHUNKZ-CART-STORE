/* ═══════════════════════════════════════════════════
   FIREBASE APP CHECK
   Proves that Firestore requests come from this website
   (via an invisible reCAPTCHA v3 check), so scripts using the
   public Firebase config can't read or write the database directly.

   DORMANT until RECAPTCHA_SITE_KEY below is filled in.
   Rollout:
     1. Firebase console → App Check → register the web app with
        reCAPTCHA v3 and paste the SITE key (not the secret) below.
     2. Deploy, then watch App Check → Firestore metrics for 1–2 weeks.
     3. Only when nearly all requests show as "verified", click
        Enforce for Cloud Firestore. Until then nothing is blocked.

   Each page loads firebase-app-check-compat.js and this file, then
   calls chunkzAppCheck() right after firebase.initializeApp().
═══════════════════════════════════════════════════ */
(function () {
  var RECAPTCHA_SITE_KEY = '';

  window.chunkzAppCheck = function () {
    if (!RECAPTCHA_SITE_KEY) return;
    try {
      if (typeof firebase === 'undefined' || !firebase.appCheck) return;
      // Local testing: prints a debug token in the console to register in the Firebase console.
      // (Never add localhost to the reCAPTCHA key's domains.)
      if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
        self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
      }
      firebase.appCheck().activate(RECAPTCHA_SITE_KEY, true); // true = keep the token refreshed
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

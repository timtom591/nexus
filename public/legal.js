'use strict';

// Fills the contact placeholder on the privacy and terms pages from /api/config.
(function () {
  var el = document.getElementById('contact');
  if (!el) return;
  fetch('/api/config')
    .then(function (r) { return r.json(); })
    .then(function (c) {
      var email = c && typeof c.contactEmail === 'string' ? c.contactEmail.trim() : '';
      if (!email) return;
      var a = document.createElement('a');
      a.href = 'mailto:' + email;
      a.textContent = email;
      el.textContent = '';
      el.appendChild(a);
    })
    .catch(function () {});
})();

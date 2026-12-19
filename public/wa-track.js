/* Google Ads (akun 870-524-1503): tag Google + konversi tiap klik WhatsApp.
   Aksi konversi di Google Ads: "Contact" (goal Contacts, primary).
   Kehitung: klik link wa.me / api.whatsapp.com / whatsapp:// / tel:0889-3939-090,
   termasuk tombol yang buka WA lewat window.open (form booking, chat bot).
   Halaman /admin nggak dilacak. */
(function () {
  var AW = 'AW-18611036760', SEND_TO = AW + '/DQ-RCNKl1M8dENjEt6pF';
  function isAdmin() { return /^\/admin(\/|$)/.test(location.pathname); }
  if (isAdmin()) return;

  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', AW);
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + AW;
  document.head.appendChild(s);

  function isWa(u) {
    u = String(u || '');
    if (/^(https?:\/\/(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com|chat\.whatsapp\.com)\b|whatsapp:)/i.test(u)) return true;
    return /^tel:(\+?62|0)?8893939090$/.test(u.replace(/[\s\-().]/g, ''));
  }
  var last = 0;
  function hit() {
    var now = Date.now();
    if (isAdmin() || now - last < 1500) return; // 1 klik = 1 konversi
    last = now;
    window.gtag('event', 'conversion', { send_to: SEND_TO, value: 1.0, currency: 'IDR', transport_type: 'beacon' });
  }

  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (a && isWa(a.href)) hit();
  }, true);

  var open = window.open;
  window.open = function (u) {
    if (isWa(u)) hit();
    return open.apply(window, arguments);
  };
})();

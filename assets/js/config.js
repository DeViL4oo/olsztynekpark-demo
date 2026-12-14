/**
 * Konfiguracja strony Olsztynek Park.
 *
 * Ceny, statusy i historia cen pochodzą z plików data/, które generuje panel administratora
 * (po każdej zmianie, synchronizacji z CRM i codziennym zadaniu cron).
 */
window.OP_CONFIG = {
  // Katalog plików data/ z cenami, statusami i historią cen.
  // Ścieżka wyliczana automatycznie względem korzenia strony (działa też z podkatalogów typu mieszkania/ bez skryptu inline).
  snapshotBase: (function () {
    var s = document.currentScript && document.currentScript.getAttribute('src');
    if (!s) {
      var list = document.getElementsByTagName('script');
      for (var i = list.length - 1; i >= 0; i--) {
        var src = list[i].getAttribute('src') || '';
        if (/assets\/js\/config\.js(\?|$)/i.test(src)) { s = src; break; }
      }
    }
    var prefix = (s || '').replace(/assets\/js\/config\.js(\?.*)?$/i, '');
    return prefix + 'data/';
  })(),

  // Formularz kontaktowy: adres usługi przyjmującej POST (np. Formspree).
  // Puste = formularz otwiera program pocztowy z gotową wiadomością.
  formEndpoint: '',

  // Dane kontaktowe
  email: 'biuro@olsztynekpark.pl',

  // Prospekt informacyjny (PDF) – adres z ustawień wtyczki Jawność Cen
  prospektUrl: 'https://olsztynekpark.pl/wp-content/uploads/2025/09/PI-olsztynek-aktualny-04.03.2024.pdf',

  // Polityka prywatności i profil Facebook (uzupełnij, jeśli adresy są inne)
  facebookUrl: 'https://www.facebook.com/'
};
window.OP_CONFIG.csvBase = window.OP_CONFIG.snapshotBase;

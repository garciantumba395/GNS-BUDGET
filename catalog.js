/* Catalogue régional : pays, devises, banques et opérateurs mobile money.
   Données pures, à compléter par région (voir docs/CONTRIBUER.md). Les noms de marque ne se traduisent pas.
   Une liste qui n'est pas exhaustive reste utilisable : le formulaire propose toujours « autre » et un nom libre.
   Vérification : voir docs/SOURCES-CATALOGUE.md (source et date par entrée ; ce qui n'est pas confirmé reste hors catalogue). */
(function (root) {
  'use strict';

  const COUNTRIES = {
    CD: {
      fr: 'RD Congo', en: 'DR Congo', lang: 'fr', cur: ['CDF', 'USD'],
      tz: ['Africa/Kinshasa', 'Africa/Lubumbashi'],
      banks: ['Rawbank', 'Equity BCDC', 'TMB', 'Ecobank', 'Access Bank', 'Afriland First Bank', 'BGFIBank', 'Standard Bank', 'UBA', 'Bank of Africa'],
      mobile: ['M-Pesa', 'Airtel Money', 'Orange Money', 'Afrimoney'],
    },
    CG: {
      fr: 'Congo-Brazzaville', en: 'Republic of the Congo', lang: 'fr', cur: ['XAF'],
      tz: ['Africa/Brazzaville'],
      banks: ['LCB Bank', 'BGFIBank', 'Crédit du Congo', 'Ecobank', 'UBA'],
      mobile: ['MTN MoMo', 'Airtel Money'],
    },
    CM: {
      fr: 'Cameroun', en: 'Cameroon', lang: 'fr', cur: ['XAF'],
      tz: ['Africa/Douala'],
      banks: ['Afriland First Bank', 'Ecobank', 'UBA', 'General Bank of Cameroon', 'BICEC', 'SCB Cameroun'],
      mobile: ['MTN MoMo', 'Orange Money'],
    },
    GA: {
      fr: 'Gabon', en: 'Gabon', lang: 'fr', cur: ['XAF'],
      tz: ['Africa/Libreville'],
      banks: ['BGFIBank', 'UGB', 'Ecobank', 'Orabank', 'AFG Bank Gabon', 'UBA'],
      mobile: ['Airtel Money', 'Moov Money'],
    },
  };

  /* Pays déduit du fuseau horaire de l'appareil (aucune donnée envoyée) ; '' si inconnu. */
  function countryFromTimezone(tz) {
    for (const [code, c] of Object.entries(COUNTRIES)) if (c.tz.includes(tz)) return code;
    return '';
  }

  const uniq = a => [...new Set(a)];

  /* Banques ou opérateurs proposés : ceux du pays, sinon l'ensemble du catalogue. */
  function providers(country, kind) {
    const key = kind === 'bank' ? 'banks' : kind === 'mobile' ? 'mobile' : null;
    if (!key) return [];
    if (COUNTRIES[country]) return COUNTRIES[country][key].slice();
    return uniq(Object.values(COUNTRIES).flatMap(c => c[key]));
  }

  /* Devises proposées pour un compte : celles du pays en premier, puis les autres. */
  function currencies(country, all) {
    const first = COUNTRIES[country] ? COUNTRIES[country].cur : [];
    return uniq([...first, ...all]);
  }

  const api = { COUNTRIES, countryFromTimezone, providers, currencies };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GNSCatalog = api;
})(typeof self !== 'undefined' ? self : globalThis);

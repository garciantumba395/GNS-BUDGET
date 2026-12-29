/* Les tests d'interface ont été écrits quand toute l'application tenait sur une seule page.
   Depuis l'ajout du menu (Accueil, Opérations, Comptes, Budgets, Réglages), une seule section est visible à la fois.
   autonav(page) fait, avant chaque action sur un élément, ce que ferait l'utilisateur : toucher l'onglet de la section qui le contient.
   Les tests de navigation (test/nav.test.js) n'utilisent PAS cette aide : ils cliquent sur les onglets. */
const ACTIONS = ['fill', 'click', 'dblclick', 'selectOption', 'check', 'uncheck', 'innerText', 'textContent', 'inputValue', 'press', 'focus', 'type', 'getAttribute', 'isChecked', 'isDisabled', 'isEnabled', 'setInputFiles', 'waitForSelector', 'innerHTML'];
const CHAIN = ['first', 'last', 'nth', 'locator', 'filter', 'and', 'or', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByTestId', 'getByTitle', 'getByAltText'];

async function ensure(page, sel) {
  if (typeof sel !== 'string') return;
  try {
    await page.evaluate(s => {
      // Sélecteurs propres à Playwright (:has-text, >>) ou dépendant de l'état (:not([hidden])) : on retient la partie que le navigateur comprend.
      const cands = [s, s.replace(/:not\(\[hidden\]\)/g, ''), s.split(/:has-text|:text|:visible| >> /)[0].replace(/:not\(\[hidden\]\)/g, '')];
      for (const c of cands) {
        let e = null;
        try { e = document.querySelector(c); } catch (x) { continue; }
        if (!e) continue;
        const v = e.closest('.view');
        if (v && v.hidden && typeof showView === 'function') {
          showView(v.dataset.view, false);
          // Aligne l'adresse sans déclencher hashchange : un hashchange en retard (machine lente) ne doit pas ramener l'ancienne section.
          try { history.replaceState(null, '', '#' + v.dataset.view); } catch (x) { /* about:blank, etc. */ }
        }
        return;
      }
    }, sel);
  } catch (e) { /* page fermée ou navigation en cours : l'action suivante échouera avec son propre message */ }
}

function wrapLocator(page, loc, sel) {
  return new Proxy(loc, {
    get(t, k) {
      const v = t[k];
      if (typeof v !== 'function') return v;
      if (ACTIONS.includes(k)) return async (...a) => { await ensure(page, sel); return t[k](...a); };
      if (CHAIN.includes(k)) return (...a) => wrapLocator(page, t[k](...a), k === 'locator' && typeof a[0] === 'string' ? sel + ' ' + a[0] : sel);
      return v.bind(t);
    },
  });
}

function autonav(page) {
  for (const k of ACTIONS) {
    const orig = page[k].bind(page);
    page[k] = async (sel, ...a) => { await ensure(page, sel); return orig(sel, ...a); };
  }
  const loc = page.locator.bind(page);
  page.locator = (sel, ...a) => wrapLocator(page, loc(sel, ...a), sel);
  return page;
}
module.exports = { autonav, ensure };

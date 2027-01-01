const SIDEBAR_STATE_KEY = 'sne-sidebar-collapsed';

function readCollapsedState() {
  try {
    return localStorage.getItem(SIDEBAR_STATE_KEY) === 'true';
  } catch {
    return false;
  }
}

function setCollapsed(shell, button, collapsed) {
  shell.classList.toggle('is-sidebar-collapsed', collapsed);
  button.setAttribute('aria-expanded', String(!collapsed));
  button.setAttribute('aria-label', collapsed ? 'Expand navigation' : 'Collapse navigation');
  button.title = collapsed ? 'Expand navigation' : 'Collapse navigation';
  button.querySelector('.sidebar-toggle__label')?.replaceChildren(document.createTextNode(collapsed ? 'Expand' : 'Collapse'));
  try {
    localStorage.setItem(SIDEBAR_STATE_KEY, String(collapsed));
  } catch {
    // The shell still works if browser storage is unavailable.
  }
}

const shell = document.querySelector('.app-shell');
const toggle = document.getElementById('sidebarToggle');
const mobileMenuToggle = document.querySelector('.mobile-menu-toggle');
const mobileMenu = document.getElementById('mobileMoreMenu');
const mobileSearchToggle = document.getElementById('mobileSearchToggle');
const mobileSearchBar = document.querySelector('.app-topbar');

if (shell && toggle) {
  setCollapsed(shell, toggle, readCollapsedState());
  toggle.addEventListener('click', () => setCollapsed(shell, toggle, !shell.classList.contains('is-sidebar-collapsed')));
}

if (mobileMenuToggle && mobileMenu) {
  const setMobileMenu = (open) => {
    mobileMenu.hidden = !open;
    mobileMenuToggle.setAttribute('aria-expanded', String(open));
  };

  mobileMenuToggle.addEventListener('click', () => setMobileMenu(mobileMenu.hidden));
  mobileMenu.addEventListener('click', (event) => {
    if (event.target?.closest?.('a')) setMobileMenu(false);
  });
  document.addEventListener('click', (event) => {
    if (!mobileMenu.hidden && !mobileMenu.contains(event.target) && !mobileMenuToggle.contains(event.target)) setMobileMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setMobileMenu(false);
  });
}

if (mobileSearchToggle && mobileSearchBar) {
  const setMobileSearch = (open) => {
    mobileSearchBar.classList.toggle('is-mobile-search-open', open);
    mobileSearchToggle.setAttribute('aria-expanded', String(open));
    if (open) document.getElementById('locationSearch')?.focus();
  };

  mobileSearchToggle.addEventListener('click', () => setMobileSearch(!mobileSearchBar.classList.contains('is-mobile-search-open')));
  window.addEventListener('snezweather:close-mobile-search', () => setMobileSearch(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setMobileSearch(false);
  });
}

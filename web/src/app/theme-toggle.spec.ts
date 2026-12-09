import { TestBed } from '@angular/core/testing';
import { ThemeToggle } from './theme-toggle';

function stubSystemTheme(dark: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('dark') ? dark : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  Object.defineProperty(window, 'matchMedia', { value: window.matchMedia, configurable: true });
}

function create() {
  const fixture = TestBed.createComponent(ThemeToggle);
  fixture.detectChanges();
  const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
  return { fixture, button };
}

describe('ThemeToggle', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => vi.unstubAllGlobals());

  it('follows a dark system setting when nothing is saved', () => {
    stubSystemTheme(true);
    const { button } = create();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(button.getAttribute('aria-label')).toBe('Switch to light mode');
  });

  it('follows a light system setting when nothing is saved', () => {
    stubSystemTheme(false);
    const { button } = create();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(button.getAttribute('aria-label')).toBe('Switch to dark mode');
  });

  it('a saved choice beats the system setting', () => {
    stubSystemTheme(true);
    localStorage.setItem('11oh.theme', 'light');
    create();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('ignores a garbage saved value', () => {
    stubSystemTheme(false);
    localStorage.setItem('11oh.theme', 'purple');
    create();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('clicking switches the theme and remembers it', () => {
    stubSystemTheme(false);
    const { fixture, button } = create();

    button.click();
    fixture.detectChanges();

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('11oh.theme')).toBe('dark');
    expect(button.getAttribute('aria-label')).toBe('Switch to light mode');

    button.click();
    fixture.detectChanges();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('11oh.theme')).toBe('light');
  });
});

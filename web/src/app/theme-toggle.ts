import { Component, signal } from '@angular/core';

type Theme = 'light' | 'dark';
const KEY = '11oh.theme';

function systemTheme(): Theme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function savedTheme(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null; // storage can be blocked (private mode); fall back to the system setting
  }
}

/**
 * Light/dark switch. Starts from the saved choice, else the system setting, and keeps
 * following the system setting until the visitor clicks. index.html applies the same
 * rule before first paint so the page never flashes the wrong theme.
 */
@Component({
  selector: 'app-theme-toggle',
  template: `
    <button
      type="button"
      class="theme-toggle"
      (click)="toggle()"
      [attr.aria-label]="theme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'"
      [attr.title]="theme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'"
    >
      {{ theme() === 'dark' ? '☀' : '☾' }}
    </button>
  `,
})
export class ThemeToggle {
  protected readonly theme = signal<Theme>(savedTheme() ?? systemTheme());

  constructor() {
    this.apply(this.theme());
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (!savedTheme()) {
        this.theme.set(systemTheme());
        this.apply(this.theme());
      }
    });
  }

  protected toggle(): void {
    const next: Theme = this.theme() === 'dark' ? 'light' : 'dark';
    this.theme.set(next);
    this.apply(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* choice just won't persist */
    }
  }

  private apply(t: Theme): void {
    document.documentElement.setAttribute('data-theme', t);
  }
}

import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ThemeToggle } from './theme-toggle';
import { WhatsNew } from './whats-new';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ThemeToggle, WhatsNew],
  template: '<app-whats-new /><app-theme-toggle /><router-outlet />',
})
export class App {}

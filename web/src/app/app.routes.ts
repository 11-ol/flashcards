import { Routes } from '@angular/router';
import { Study } from './study/study';
import { Admin } from './admin/admin';

export const routes: Routes = [
  { path: '', component: Study, title: '11-OH Interview Cards' },
  { path: 'admin', component: Admin, title: 'Admin · 11-OH Interview Cards' },
  { path: '**', redirectTo: '' },
];

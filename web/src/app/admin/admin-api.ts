import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';

export interface Card {
  id: string;
  question: string;
  category: string;
  type: string;
  level: string;
  status: 'Unanswered' | 'Answered' | 'Verified';
  answer: string;
  sources: string[];
  submittedBy: string;
}

export interface QuestionInput {
  question: string;
  category: string;
  type: string;
  level: string;
  status: string;
  answer: string;
  sources: string[];
  submittedBy: string;
}

export interface QSet {
  id: string;
  name: string;
  description: string;
  questionIds: string[];
}

export interface SetInput {
  name: string;
  description: string;
  questionIds: string[];
}

export interface Options {
  types: string[];
  levels: string[];
  statuses: string[];
}

const KEY_STORAGE = 'flashcards.adminKey';

/** Talks to the admin API. The key lives in sessionStorage, so closing the tab signs you out. */
@Injectable({ providedIn: 'root' })
export class AdminApi {
  private readonly http = inject(HttpClient);
  readonly key = signal(sessionStorage.getItem(KEY_STORAGE) ?? '');

  setKey(key: string) {
    this.key.set(key);
    if (key) sessionStorage.setItem(KEY_STORAGE, key);
    else sessionStorage.removeItem(KEY_STORAGE);
  }

  private opts() {
    return { headers: new HttpHeaders({ 'X-Admin-Key': this.key() }) };
  }

  ping() {
    return this.http.get<{ ok: boolean }>('/api/admin/ping', this.opts());
  }
  options() {
    return this.http.get<Options>('/api/admin/options', this.opts());
  }
  questions() {
    return this.http.get<Card[]>('/api/questions');
  }
  createQuestion(q: QuestionInput) {
    return this.http.post<Card>('/api/admin/questions', q, this.opts());
  }
  updateQuestion(id: string, q: QuestionInput) {
    return this.http.put<Card>(`/api/admin/questions/${encodeURIComponent(id)}`, q, this.opts());
  }
  deleteQuestion(id: string) {
    return this.http.delete<void>(`/api/admin/questions/${encodeURIComponent(id)}`, this.opts());
  }
  sets() {
    return this.http.get<QSet[]>('/api/admin/sets', this.opts());
  }
  createSet(s: SetInput) {
    return this.http.post<QSet>('/api/admin/sets', s, this.opts());
  }
  updateSet(id: string, s: SetInput) {
    return this.http.put<QSet>(`/api/admin/sets/${encodeURIComponent(id)}`, s, this.opts());
  }
  deleteSet(id: string) {
    return this.http.delete<void>(`/api/admin/sets/${encodeURIComponent(id)}`, this.opts());
  }
}

import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { AdminApi, Card, Options, QSet } from './admin-api';

interface Draft {
  id: string | null;
  question: string;
  category: string;
  type: string;
  level: string;
  status: string;
  answerText: string;
  sourcesText: string;
  submittedBy: string;
}

interface SetDraft {
  id: string | null;
  name: string;
  description: string;
  ids: string[];
}

@Component({
  selector: 'app-admin',
  imports: [FormsModule],
  styleUrl: './admin.css',
  templateUrl: './admin.html',
})
export class Admin implements OnInit {
  private readonly api = inject(AdminApi);

  // sign-in
  protected readonly signedIn = signal(false);
  protected readonly checking = signal(false);
  protected keyInput = '';
  protected readonly loginError = signal<string | null>(null);

  // shared
  protected readonly tab = signal<'questions' | 'sets'>('questions');
  protected readonly cards = signal<Card[]>([]);
  protected readonly sets = signal<QSet[]>([]);
  protected readonly options = signal<Options>({
    types: ['Technical', 'Behavioral', 'Situational'],
    levels: ['Any', 'Junior', 'Mid', 'Senior'],
    statuses: ['Unanswered', 'Answered', 'Verified'],
  });
  protected readonly message = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});
  protected readonly saving = signal(false);

  // questions tab
  protected readonly search = signal('');
  protected readonly filterStatus = signal('');
  protected readonly filterCategory = signal('');
  protected readonly draft = signal<Draft | null>(null);

  // sets tab
  protected readonly setDraft = signal<SetDraft | null>(null);
  protected readonly pickerSearch = signal('');
  protected readonly sheetSet = signal<QSet | null>(null);
  protected readonly includeAnswers = signal(false);

  protected readonly categories = computed(() =>
    [...new Set(this.cards().map((c) => c.category))].sort((a, b) => a.localeCompare(b)),
  );

  protected readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.cards().filter(
      (c) =>
        (!this.filterStatus() || c.status === this.filterStatus()) &&
        (!this.filterCategory() || c.category === this.filterCategory()) &&
        (!q || `${c.question} ${c.category} ${c.answer}`.toLowerCase().includes(q)),
    );
  });

  protected readonly pickerList = computed(() => {
    const q = this.pickerSearch().trim().toLowerCase();
    return this.cards().filter((c) => !q || `${c.question} ${c.category}`.toLowerCase().includes(q));
  });

  protected readonly selectedCards = computed(() => {
    const d = this.setDraft();
    if (!d) return [];
    const byId = new Map(this.cards().map((c) => [c.id, c]));
    return d.ids.map((id) => ({ id, card: byId.get(id) ?? null }));
  });

  protected readonly sheetCards = computed(() => {
    const s = this.sheetSet();
    if (!s) return [];
    const byId = new Map(this.cards().map((c) => [c.id, c]));
    return s.questionIds.map((id) => byId.get(id)).filter((c): c is Card => !!c);
  });

  ngOnInit() {
    if (this.api.key()) this.signIn(this.api.key());
  }

  // ---------- sign-in ----------

  protected login() {
    const key = this.keyInput.trim();
    if (!key) {
      this.loginError.set('Enter your admin key.');
      return;
    }
    this.signIn(key);
  }

  private signIn(key: string) {
    this.checking.set(true);
    this.loginError.set(null);
    this.api.setKey(key);
    this.api.ping().subscribe({
      next: () => {
        this.checking.set(false);
        this.signedIn.set(true);
        this.keyInput = '';
        this.loadAll();
      },
      error: (e: HttpErrorResponse) => {
        this.checking.set(false);
        this.api.setKey('');
        this.loginError.set(this.explain(e));
      },
    });
  }

  protected signOut(note?: string) {
    this.api.setKey('');
    this.signedIn.set(false);
    this.draft.set(null);
    this.setDraft.set(null);
    this.sheetSet.set(null);
    this.loginError.set(note ?? null);
  }

  private loadAll() {
    this.api.options().subscribe({ next: (o) => this.options.set(o), error: (e) => this.fail(e) });
    this.reloadCards();
    this.reloadSets();
  }

  private reloadCards() {
    this.api.questions().subscribe({ next: (c) => this.cards.set(c), error: (e) => this.fail(e) });
  }

  private reloadSets() {
    this.api.sets().subscribe({ next: (s) => this.sets.set(s), error: (e) => this.fail(e) });
  }

  // ---------- errors / messages ----------

  private explain(e: HttpErrorResponse): string {
    if (e.status === 0) return 'Could not reach the API. Is it running?';
    return e.error?.error ?? `Something went wrong (HTTP ${e.status}).`;
  }

  private fail(e: HttpErrorResponse) {
    this.saving.set(false);
    if (e.status === 401) {
      this.signOut('Your admin key was rejected. Sign in again.');
      return;
    }
    if (e.status === 400 && e.error?.errors) {
      this.fieldErrors.set(e.error.errors);
      this.error.set('Please fix the highlighted fields.');
      return;
    }
    this.error.set(this.explain(e));
  }

  private ok(text: string) {
    this.error.set(null);
    this.fieldErrors.set({});
    this.message.set(text);
    setTimeout(() => this.message.set(null), 4000);
  }

  private clearFeedback() {
    this.error.set(null);
    this.fieldErrors.set({});
    this.message.set(null);
  }

  protected switchTab(t: 'questions' | 'sets') {
    this.clearFeedback();
    this.tab.set(t);
  }

  // ---------- questions ----------

  protected newQuestion() {
    this.clearFeedback();
    this.draft.set({
      id: null,
      question: '',
      category: '',
      type: 'Technical',
      level: 'Any',
      status: 'Unanswered',
      answerText: '',
      sourcesText: '',
      submittedBy: '',
    });
  }

  protected edit(c: Card) {
    this.clearFeedback();
    this.draft.set({
      id: c.id,
      question: c.question,
      category: c.category,
      type: c.type,
      level: c.level,
      status: c.status,
      answerText: c.answer,
      sourcesText: c.sources.join('\n'),
      submittedBy: c.submittedBy,
    });
  }

  protected cancelDraft() {
    this.clearFeedback();
    this.draft.set(null);
  }

  protected saveQuestion() {
    const d = this.draft();
    if (!d) return;
    this.clearFeedback();
    this.saving.set(true);
    const body = {
      question: d.question,
      category: d.category,
      type: d.type,
      level: d.level,
      status: d.status,
      answer: d.answerText,
      sources: d.sourcesText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
      submittedBy: d.submittedBy,
    };
    const req = d.id ? this.api.updateQuestion(d.id, body) : this.api.createQuestion(body);
    req.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.draft.set(null);
        this.reloadCards();
        this.ok(d.id ? 'Question saved.' : `Question added as ${saved.id}.`);
      },
      error: (e) => this.fail(e),
    });
  }

  protected removeQuestion(c: Card) {
    if (!confirm(`Delete this question?\n\n"${c.question}"\n\nIt will also be removed from any sets. A backup of the workbook is kept.`)) return;
    this.clearFeedback();
    this.api.deleteQuestion(c.id).subscribe({
      next: () => {
        this.reloadCards();
        this.reloadSets();
        this.ok('Question deleted.');
      },
      error: (e) => this.fail(e),
    });
  }

  // ---------- sets ----------

  protected newSet() {
    this.clearFeedback();
    this.pickerSearch.set('');
    this.setDraft.set({ id: null, name: '', description: '', ids: [] });
  }

  protected editSet(s: QSet) {
    this.clearFeedback();
    this.pickerSearch.set('');
    this.setDraft.set({ id: s.id, name: s.name, description: s.description, ids: [...s.questionIds] });
  }

  protected cancelSet() {
    this.clearFeedback();
    this.setDraft.set(null);
  }

  protected isPicked(id: string): boolean {
    return this.setDraft()?.ids.includes(id) ?? false;
  }

  protected togglePick(id: string) {
    this.setDraft.update((d) => {
      if (!d) return d;
      const ids = d.ids.includes(id) ? d.ids.filter((x) => x !== id) : [...d.ids, id];
      return { ...d, ids };
    });
  }

  protected move(index: number, delta: -1 | 1) {
    this.setDraft.update((d) => {
      if (!d) return d;
      const to = index + delta;
      if (to < 0 || to >= d.ids.length) return d;
      const ids = [...d.ids];
      [ids[index], ids[to]] = [ids[to], ids[index]];
      return { ...d, ids };
    });
  }

  protected onSetField(field: 'name' | 'description', event: Event) {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement).value;
    this.setDraft.update((d) => (d ? { ...d, [field]: value } : d));
  }

  protected saveSet() {
    const d = this.setDraft();
    if (!d) return;
    this.clearFeedback();
    this.saving.set(true);
    const body = { name: d.name, description: d.description, questionIds: d.ids };
    const req: Observable<QSet> = d.id ? this.api.updateSet(d.id, body) : this.api.createSet(body);
    req.subscribe({
      next: () => {
        this.saving.set(false);
        this.setDraft.set(null);
        this.reloadSets();
        this.ok('Set saved.');
      },
      error: (e) => this.fail(e),
    });
  }

  protected removeSet(s: QSet) {
    if (!confirm(`Delete the set "${s.name}"? The questions themselves are not deleted.`)) return;
    this.clearFeedback();
    this.api.deleteSet(s.id).subscribe({
      next: () => {
        this.reloadSets();
        this.ok('Set deleted.');
      },
      error: (e) => this.fail(e),
    });
  }

  // ---------- interviewer sheet ----------

  protected openSheet(s: QSet) {
    this.clearFeedback();
    this.includeAnswers.set(false);
    this.sheetSet.set(s);
  }

  protected closeSheet() {
    this.sheetSet.set(null);
  }

  protected print() {
    window.print();
  }

  protected async copyText() {
    const s = this.sheetSet();
    if (!s) return;
    const lines = [s.name, s.description, ''].filter((l, i) => i !== 1 || l);
    this.sheetCards().forEach((c, i) => {
      lines.push(`${i + 1}. ${c.question}`);
      if (this.includeAnswers() && c.answer) lines.push(`   Answer (${c.status}): ${c.answer}`);
      lines.push('');
    });
    try {
      await navigator.clipboard.writeText(lines.join('\n').trim());
      this.ok('Copied to the clipboard.');
    } catch {
      this.error.set('Could not copy. Use Print instead.');
    }
  }

  protected shorten(text: string, max = 90): string {
    return text.length > max ? text.slice(0, max - 1) + '…' : text;
  }
}

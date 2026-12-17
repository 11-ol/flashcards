import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Study } from './study';

const CARDS = [
  { id: 'q1', question: 'What is DNS?', category: 'Web', type: 'Technical', level: 'Any', status: 'Verified', answer: 'Names to IPs.', sources: ['https://www.example.com/dns'], submittedBy: '' },
  { id: 'q2', question: 'Tell me about a conflict.', category: 'Teamwork', type: 'Behavioral', level: 'Any', status: 'Unanswered', answer: '', sources: [], submittedBy: '' },
  { id: 'q3', question: 'What is a JWT?', category: 'Security', type: 'Technical', level: 'Mid', status: 'Answered', answer: 'A signed token.', sources: [], submittedBy: 'Sam' },
];

describe('Study', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function load(cards: unknown[] = CARDS) {
    const fixture = TestBed.createComponent(Study);
    fixture.detectChanges();
    http.expectOne('/api/questions').flush(cards);
    fixture.detectChanges();
    return { fixture, study: fixture.componentInstance as any, el: fixture.nativeElement as HTMLElement };
  }

  it('shows the brand and loads the questions from the API', () => {
    const { el } = load();
    expect(el.querySelector('h1')?.textContent).toContain('11-OL Study Cards');
    expect(el.textContent).toContain('Card 1 of 3');
    expect(el.textContent).toContain('What is DNS?');
  });

  it('shows a friendly message when the API is down', () => {
    const fixture = TestBed.createComponent(Study);
    fixture.detectChanges();
    http.expectOne('/api/questions').flush('nope', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Could not load the questions');
  });

  it('flips a card and flips it back', () => {
    const { study } = load();
    expect(study.flipped()).toBe(false);
    study.flip();
    expect(study.flipped()).toBe(true);
    study.flip();
    expect(study.flipped()).toBe(false);
  });

  it('moves forward and wraps around at the end of the deck', () => {
    const { study } = load();
    study.next(); study.next();
    expect(study.current().id).toBe('q3');
    study.next();
    expect(study.current().id).toBe('q1');
    study.prev();
    expect(study.current().id).toBe('q3');
  });

  it('lists the categories and types for the filters, sorted', () => {
    const { study } = load();
    expect(study.categories()).toEqual(['Security', 'Teamwork', 'Web']);
    expect(study.types()).toEqual(['Behavioral', 'Technical']);
  });

  it('filters by category, type and answer status together', () => {
    const { study } = load();
    study.type.set('Technical');
    expect(study.deck().map((c: any) => c.id)).toEqual(['q1', 'q3']);
    study.status.set('Verified');
    expect(study.deck().map((c: any) => c.id)).toEqual(['q1']);
    study.category.set('Security');
    expect(study.deck()).toEqual([]);
    expect(study.current()).toBeNull();
  });

  it('keeps the position valid when a filter shrinks the deck', () => {
    const { fixture, study } = load();
    study.next(); study.next(); // on q3
    study.category.set('Web');
    fixture.detectChanges();
    expect(study.index()).toBe(0);
    expect(study.current().id).toBe('q1');
  });

  it('marks a card, advances, and saves progress', () => {
    const { fixture, study } = load();
    study.mark('known');
    fixture.detectChanges();
    expect(study.current().id).toBe('q2');
    expect(study.knownCount()).toBe(1);
    expect(JSON.parse(localStorage.getItem('flashcards.progress.v1')!)).toEqual({ q1: 'known' });
  });

  it('restores saved progress on load', () => {
    localStorage.setItem('flashcards.progress.v1', JSON.stringify({ q2: 'review' }));
    const { study } = load();
    expect(study.reviewCount()).toBe(1);
  });

  it('survives corrupted saved progress', () => {
    localStorage.setItem('flashcards.progress.v1', '{not json');
    const { study } = load();
    expect(study.progress()).toEqual({});
  });

  it('can hide cards already known, and reset progress', () => {
    const { fixture, study } = load();
    study.mark('known');
    study.hideKnown.set(true);
    fixture.detectChanges();
    expect(study.deck().map((c: any) => c.id)).toEqual(['q2', 'q3']);
    study.resetProgress();
    expect(study.deck().length).toBe(3);
  });

  it('shuffles deterministically for a given seed and keeps every card', () => {
    const { study } = load();
    study.shuffled.set(true);
    const first = study.deck().map((c: any) => c.id);
    expect([...first].sort()).toEqual(['q1', 'q2', 'q3']);
    expect(study.deck().map((c: any) => c.id)).toEqual(first);
  });

  it('labels behavioral answers differently from technical ones', () => {
    const { study } = load();
    expect(study.answerLabel(CARDS[0])).toBe('Answer');
    expect(study.answerLabel(CARDS[1])).toBe('What a strong answer looks like');
  });

  it('shows just the host name for sources', () => {
    const { study } = load();
    expect(study.hostOf('https://www.example.com/dns')).toBe('example.com');
    expect(study.hostOf('not a url')).toBe('not a url');
  });

  it('arrow keys move between cards, but not while typing in a form field', () => {
    const { study } = load();
    study.onKey({ key: 'ArrowRight', target: document.body } as unknown as KeyboardEvent);
    expect(study.current().id).toBe('q2');
    study.onKey({ key: 'ArrowRight', target: document.createElement('select') } as unknown as KeyboardEvent);
    expect(study.current().id).toBe('q2');
    study.onKey({ key: 'ArrowLeft', target: document.body } as unknown as KeyboardEvent);
    expect(study.current().id).toBe('q1');
  });
  describe('read aloud', () => {
    let speak: ReturnType<typeof vi.fn>;
    let cancel: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      speak = vi.fn();
      cancel = vi.fn();
      vi.stubGlobal('speechSynthesis', { speak, cancel });
      vi.stubGlobal(
        'SpeechSynthesisUtterance',
        class {
          rate = 1;
          onend: (() => void) | null = null;
          onerror: (() => void) | null = null;
          constructor(public text: string) {}
        },
      );
    });

    afterEach(() => vi.unstubAllGlobals());

    it('reads the question when the question side is showing', () => {
      const { study } = load();
      speak.mockClear();
      study.readAloud();
      expect(speak).toHaveBeenCalledTimes(1);
      expect(speak.mock.calls[0][0].text).toBe('What is DNS?');
    });

    it('reads the answer once the card is flipped', () => {
      const { study } = load();
      study.flip();
      speak.mockClear();
      study.readAloud();
      expect(speak.mock.calls[0][0].text).toBe('Answer. Names to IPs.');
    });

    it('says so when a card has no answer yet', () => {
      const { study } = load();
      study.next();
      study.flip();
      speak.mockClear();
      study.readAloud();
      expect(speak.mock.calls[0][0].text).toBe('There is no answer for this card yet.');
    });

    it('stops speaking when you move to another card', () => {
      const { fixture, study } = load();
      cancel.mockClear();
      study.next();
      fixture.detectChanges();
      expect(cancel).toHaveBeenCalled();
    });

    it('reads each new card by itself only when auto-read is on, and remembers the setting', () => {
      const { fixture, study } = load();
      speak.mockClear();
      study.next();
      fixture.detectChanges();
      expect(speak).not.toHaveBeenCalled();

      study.toggleAutoRead({ target: { checked: true } } as unknown as Event);
      fixture.detectChanges();
      speak.mockClear();
      study.next();
      fixture.detectChanges();
      expect(speak.mock.calls[0][0].text).toBe('What is a JWT?');
      expect(JSON.parse(localStorage.getItem('flashcards.speech.v1')!).auto).toBe(true);
    });

    it('applies the chosen speed and ignores speeds that are not offered', () => {
      const { study } = load();
      study.setSpeechRate({ target: { value: '1.5' } } as unknown as Event);
      study.setSpeechRate({ target: { value: '9' } } as unknown as Event);
      speak.mockClear();
      study.readAloud();
      expect(speak.mock.calls[0][0].rate).toBe(1.5);
    });
  });
  describe('phone layout and swiping', () => {
    it('shows Show answer before flipping, then Review again and Got it', () => {
      const { fixture, el, study } = load();
      const labels = () =>
        Array.from(el.querySelectorAll('.main-action button')).map((b) => b.textContent!.trim());
      expect(labels()).toEqual(['Show answer']);
      study.flip();
      fixture.detectChanges();
      expect(labels()).toEqual(['Review again', 'Got it']);
    });

    it('marks a flipped card as known on a swipe right and to review on a swipe left', () => {
      const { study } = load();
      study.flip();
      study.dragStart({ clientX: 100 });
      study.dragMove({ clientX: 200 });
      study.dragEnd();
      study.flip(); // the click the browser fires after the drag is ignored
      expect(study.progress()['q1']).toBe('known');
      expect(study.current().id).toBe('q2');
      expect(study.flipped()).toBe(false);

      study.flip();
      study.dragStart({ clientX: 200 });
      study.dragMove({ clientX: 100 });
      study.dragEnd();
      study.flip();
      expect(study.progress()['q2']).toBe('review');
    });

    it('ignores short drags and swipes on a card that is not flipped', () => {
      const { study } = load();
      study.dragStart({ clientX: 100 });
      study.dragMove({ clientX: 300 });
      study.dragEnd();
      study.flip(); // the click after the drag
      expect(study.progress()).toEqual({});
      expect(study.flipped()).toBe(false);

      study.flip();
      study.dragStart({ clientX: 100 });
      study.dragMove({ clientX: 140 });
      study.dragEnd();
      expect(study.progress()).toEqual({});
      expect(study.dragX()).toBe(0);
    });

    it('does not flip the card when a drag ends with a click', () => {
      const { study } = load();
      study.dragStart({ clientX: 100 });
      study.dragMove({ clientX: 130 });
      study.dragEnd();
      study.flip(); // the click the browser fires after the drag
      expect(study.flipped()).toBe(false);
      study.flip();
      expect(study.flipped()).toBe(true);
    });

    it('fills the progress ring with the share of cards marked Got it', () => {
      const { study } = load();
      expect(study.knownPercent()).toBe(0);
      study.flip();
      study.mark('known');
      expect(study.knownPercent()).toBe(33);
    });

    it('counts the filters that are switched on', () => {
      const { study } = load();
      expect(study.activeFilterCount()).toBe(0);
      study.type.set('Technical');
      study.shuffled.set(true);
      expect(study.activeFilterCount()).toBe(2);
    });
  });
});

import { TestBed } from '@angular/core/testing';
import { type ActivatedRouteSnapshot, type RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';

import { linkFromFragment } from './lesson-api';
import { lessonLinkGuard } from './lesson-link.guard';

const LINK = `lesson-0123456789ab.student.1999999999.${'a'.repeat(43)}`;

function run(fragment: string | null) {
  return TestBed.runInInjectionContext(() => lessonLinkGuard({ fragment } as ActivatedRouteSnapshot, {} as RouterStateSnapshot));
}

describe('lessonLinkGuard', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));

  it('lets a well-formed lesson link through', () => {
    expect(run(`lesson=${LINK}`)).toBe(true);
  });

  it('sends a missing or malformed link back to the start page', () => {
    for (const fragment of [null, '', 'lesson=', `lesson=${LINK}x`, `lesson=${LINK.replace('student', 'admin')}`]) {
      const result = run(fragment);
      expect(result instanceof UrlTree).toBe(true);
      expect(String(result)).toBe('/');
    }
  });
});

describe('linkFromFragment', () => {
  it('reads the lesson parameter of the fragment', () => {
    expect(linkFromFragment(`lesson=${LINK}`)).toBe(LINK);
    expect(linkFromFragment(`x=1&lesson=${LINK}`)).toBe(LINK);
    expect(linkFromFragment('lesson=../../etc')).toBeNull();
  });
});

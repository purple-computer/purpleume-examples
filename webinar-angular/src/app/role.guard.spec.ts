import { TestBed } from '@angular/core/testing';
import { type PartialMatchRouteSnapshot, type Route, UrlTree, provideRouter } from '@angular/router';

import { roleGuard } from './role.guard';
import { WebinarApi, type Session } from './webinar-api';

let current: Session | null = null;
const pia: Session = { role: 'presenter', name: 'Pia', identity: 'presenter-1' };
const ann: Session = { role: 'attendee', name: 'Ann', identity: 'attendee-1' };

function run(role: 'presenter' | 'attendee', session: Session | null) {
  current = session;
  return TestBed.runInInjectionContext(() => roleGuard(role)({} as Route, [], {} as PartialMatchRouteSnapshot) as Promise<boolean | UrlTree>);
}

describe('roleGuard', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: WebinarApi, useValue: { session: async () => current } }] }));

  it('lets the matching role through', async () => {
    expect(await run('presenter', pia)).toBe(true);
    expect(await run('attendee', ann)).toBe(true);
  });

  it('sends a visitor without a session to the join form', async () => {
    expect(String(await run('attendee', null))).toBe('/');
  });

  it('sends the other role to its own page', async () => {
    expect(String(await run('presenter', ann))).toBe('/watch');
    expect(String(await run('attendee', pia))).toBe('/stage');
  });
});

import { visitorOf } from './event';

/** True when the request comes from the producer. */
export function isProducer(request: Request): boolean {
  const v = visitorOf(request);
  return v?.role === 'crew' && v.as === 'producer';
}

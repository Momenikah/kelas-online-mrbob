// Sliding window rate limiter behind the integration API limits (spec 0002). covers: AC-6 (429 and Retry-After)
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimiter } = require('../../src/utils/rateLimiter');

// A clock the test moves by hand.
const jam = (mulai = 0) => {
  const c = { t: mulai };
  c.now = () => c.t;
  return c;
};

describe('createRateLimiter', () => {
  test('allows exactly limit hits inside the window, then reports the key as limited', () => {
    const clock = jam();
    const laju = createRateLimiter({ limit: 3, windowMs: 1000, now: clock.now });
    assert.deepEqual([laju.take('a'), laju.take('a'), laju.take('a')], [true, true, true]);
    assert.equal(laju.isLimited('a'), true);
    assert.equal(laju.take('a'), false);
  });

  test('a refused attempt is not counted, so the key frees up once the window passes', () => {
    const clock = jam();
    const laju = createRateLimiter({ limit: 1, windowMs: 1000, now: clock.now });
    laju.take('a');
    clock.t = 500;
    assert.equal(laju.take('a'), false);
    clock.t = 1000;
    assert.equal(laju.take('a'), true);
  });

  test('hits leave the window one by one, at exactly windowMs after they happened', () => {
    const clock = jam();
    const laju = createRateLimiter({ limit: 2, windowMs: 1000, now: clock.now });
    laju.hit('a');
    clock.t = 600;
    laju.hit('a');
    clock.t = 999;
    assert.equal(laju.isLimited('a'), true);
    clock.t = 1000;
    assert.equal(laju.isLimited('a'), false);
    laju.hit('a');
    assert.equal(laju.isLimited('a'), true);
  });

  test('keys are counted separately', () => {
    const laju = createRateLimiter({ limit: 1, windowMs: 1000, now: jam().now });
    laju.take('a');
    assert.equal(laju.take('b'), true);
  });

  test('Retry-After is 0 while not limited and counts whole seconds until the oldest hit expires', () => {
    const clock = jam();
    const laju = createRateLimiter({ limit: 2, windowMs: 60000, now: clock.now });
    laju.hit('a');
    assert.equal(laju.retryAfterSec('a'), 0);
    clock.t = 600;
    laju.hit('a');
    assert.equal(laju.retryAfterSec('a'), 60);
    clock.t = 59500;
    assert.equal(laju.retryAfterSec('a'), 1);
  });

  test('Retry-After never says 0 to a caller who is still limited', () => {
    const clock = jam();
    const laju = createRateLimiter({ limit: 1, windowMs: 1000, now: clock.now });
    laju.hit('a');
    clock.t = 999.9;
    assert.equal(laju.retryAfterSec('a'), 1);
  });
});

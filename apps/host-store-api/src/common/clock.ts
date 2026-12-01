/**
 * The API's source of "now". Code asks the injected Clock instead of calling new Date(),
 * so time can be frozen to match the seeded data (HOST_CLOCK_NOW) without changing logic.
 */
export abstract class Clock {
  /** The current instant. */
  abstract now(): Date;
}

/** The real time. */
class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}

/** Always the same instant (the seed's reference date), so "late" and "expired" match the data. */
class FixedClock extends Clock {
  constructor(private readonly instant: Date) {
    super();
  }

  now(): Date {
    return new Date(this.instant);
  }
}

/** A FixedClock when HOST_CLOCK_NOW is set, else the system clock. */
export function createClock(fixedIso: string | undefined): Clock {
  return fixedIso ? new FixedClock(new Date(fixedIso)) : new SystemClock();
}

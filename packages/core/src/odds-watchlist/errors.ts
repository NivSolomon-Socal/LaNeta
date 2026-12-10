/** The sports API answered 404: the event is no longer in the feed (finished or removed). Not an outage. */
export class OddsEventNotFoundError extends Error {
  constructor(eventId: string) {
    super(`Event ${eventId} not found`);
    this.name = "OddsEventNotFoundError";
  }
}

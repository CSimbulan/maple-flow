import { ApolloLink } from "@apollo/client";
import { OperationTypeNode } from "graphql";
import { Observable } from "rxjs";

let inFlight = 0;
let started = 0;

/** How many of this tab's mutations are waiting for the server. */
export const mutationsInFlight = () => inFlight;

/** How many mutations this tab has sent so far (to tell whether one started meanwhile). */
export const mutationsStarted = () => started;

/**
 * Counts this tab's mutations while they're on their way. Live updates wait for them: a refetch
 * that reads the board before our own move is saved would briefly put the card back.
 */
export const mutationTracker = new ApolloLink((operation, forward) => {
  if (operation.operationType !== OperationTypeNode.MUTATION) return forward(operation);
  return new Observable((observer) => {
    inFlight++;
    started++;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      inFlight--;
    };
    const subscription = forward(operation).subscribe({
      next: (value) => observer.next(value),
      error: (err) => {
        finish();
        observer.error(err);
      },
      complete: () => {
        finish();
        observer.complete();
      },
    });
    return () => {
      finish();
      subscription.unsubscribe();
    };
  });
});

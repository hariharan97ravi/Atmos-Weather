/**
 * The person's "pause animations" choice (WCAG 2.2.2), saved with the other settings. While it is on, nothing moves
 * by itself; movement that only answers their own tilt or mouse stays. Home provides it; anything outside reads false.
 */
import { createContext, useContext } from 'react';

export const PausedContext = createContext(false);

export const usePaused = (): boolean => useContext(PausedContext);

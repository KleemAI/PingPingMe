import { warmSession } from "./startup";

// Imported before screen modules so native storage and network I/O can run
// while the navigation tree is being evaluated.
warmSession();

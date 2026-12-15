/**
 * The clients, kept in context around Root. Root holds only the clients something reads: the ones
 * its services name. A service reads them with
 * `use(Clients)`. A client's name is its path below `src/clients/`: `rest/axios` is
 * `clients.rest.axios`.
 */
import { createContext } from "react";

/** Root's clients, by name; each service's hook destructures the ones it reads. */
export const Clients = createContext<object>({});

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
//
// Copyright (c) 2026 Jake Lazaroff https://github.com/jakelazaroff/tinyquery

/** @typedef {"loading" | "success" | "error"} QueryStatus */

/**
 * @template [T=unknown]
 * @typedef {{ status: QueryStatus, data?: T, error?: any }} QueryState
 */

/**
 * @template Params
 * @template {any[]} Key
 * @template Data
 * @typedef {object} QueryOptions
 * @property {Params} params
 * @property {(params: Params) => Key} key
 * @property {(key: Key) => Promise<Data>} query
 * @property {(state: QueryState) => void} set
 */

/** @template T */
class Observable {
	/** @type {Set<(value: T) => void>} */
	#subscribers = new Set();

	/** @type {T} */
	#value;

	/** @param {T} value */
	constructor(value) {
		this.#value = value;
	}

	get() {
		return this.#value;
	}

	/** @param {T} value */
	set(value) {
		this.#value = value;
		for (const fn of this.#subscribers) fn(value);
	}

	/** @param {(value: T) => void} fn */
	subscribe(fn) {
		this.#subscribers.add(fn);
		return () => this.#subscribers.delete(fn);
	}
}

/**
 * @template Params
 * @template {any[]} Key
 * @template Data
 */
export class Query {
	/** @type {QueryState} */
	static DEFAULT_STATE = { status: "success", data: undefined };

	#fetched = false;

	/** @type {QueryClient} */
	#client;

	/** @type {(key: Key) => Promise<Data>} */
	#fn;

	/** @type {(params: Params) => Key} */
	#key;

	/** @type {Params} */
	#params;

	/** @type {(state: QueryState) => void} */
	#set;

	/** @type {(() => void) | null} */
	#unsub = null;

	/**
	 * @param {QueryClient} client
	 * @param {QueryOptions<Params, Key, Data>} options
	 */
	constructor(client, { params, key, query, set }) {
		this.#client = client;
		this.#fn = query;
		this.#key = key;
		this.#params = params;
		this.#set = set;
		this.#set(client.obs(JSON.stringify(key(params))).get());
	}

	/** @param {Params} value */
	set params(value) {
		const key = this.#key(value);
		if (JSON.stringify(this.#key(this.#params)) === JSON.stringify(key)) return;
		this.#params = value;

		this.#fetch(key);
	}

	/** @param {Key} [key] */
	async #fetch(key = this.#key(this.#params)) {
		this.#fetched = true;
		this[Symbol.dispose]();

		const keystr = JSON.stringify(key);
		const obs = this.#client.obs(keystr);
		this.#set(obs.get());
		this.#unsub = obs.subscribe((s) => this.#set(s));
		await this.#client.query(keystr, () => this.#fn(key));
	}

	async refetch() {
		await this.#fetch();
	}

	/**
	 * Fetch a query and store the result in the cache without mounting it.
	 * @param {Params} params
	 */
	async prefetch(params) {
		const key = this.#key(params);
		this.#client.query(JSON.stringify(key), () => this.#fn(key));
	}

	[Symbol.dispose]() {
		this.#unsub?.();
		this.#unsub = null;
	}

	ensureFetched() {
		if (!this.#fetched) this.#fetch();
	}
}

export class QueryClient {
	/** @type {Map<string, Observable<QueryState>>} */
	#queries = new Map();

	/** @type {Map<string, Promise<any>>} */
	#inflight = new Map();

	/** @type {((key: string) => unknown) | undefined} */
	#initialData;

	/**
	 * @param {object} [options]
	 * @param {(key: string) => unknown} [options.initialData] Seeds a key's cache entry the first time the key
	 *   is used, e.g. from persistent storage. Return `undefined` for no data.
	 */
	constructor({ initialData } = {}) {
		this.#initialData = initialData;
	}

	/**
	 * Return the observable query value for a given key.
	 *
	 * @param {string} key
	 */
	obs(key) {
		let obs = this.#queries.get(key);

		if (!obs) {
			obs = new Observable({ ...Query.DEFAULT_STATE, data: this.#initialData?.(key) });
			this.#queries.set(key, obs);
		}

		return obs;
	}

	/**
	 * Run the query and store the result in the cache. Calls for a key that is
	 * already loading share the in-flight request.
	 *
	 * @template T
	 * @param {string} key
	 * @param {() => Promise<T>} query
	 * @returns {Promise<T>}
	 */
	query(key, query) {
		let promise = this.#inflight.get(key);

		if (!promise) {
			promise = this.#run(key, query).finally(() => this.#inflight.delete(key));
			this.#inflight.set(key, promise);
		}

		return promise;
	}

	/**
	 * @template T
	 * @param {string} key
	 * @param {() => Promise<T>} query
	 */
	async #run(key, query) {
		const obs = this.obs(key);
		obs.set({ ...obs.get(), status: "loading" });

		try {
			const data = await query();
			obs.set({ status: "success", data });
			return data;
		} catch (error) {
			obs.set({ status: "error", error });
			throw error;
		}
	}
}

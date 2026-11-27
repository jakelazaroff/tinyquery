// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
//
// Copyright (c) 2026 Jake Lazaroff https://github.com/jakelazaroff/tinyquery

import { signal } from "@preact/signals";
import { Query as CoreQuery } from "../tinyquery.js";

/**
 * @template Params
 * @template {any[]} Key
 * @template Data
 * @extends {CoreQuery<Params, Key, Data>}
 */
export class Query extends CoreQuery {
	/** @type {import("@preact/signals").Signal<import("../tinyquery.js").QueryState>} */
	#state;

	/**
	 * @param {import("../tinyquery.js").QueryClient} client
	 * @param {Omit<import("../tinyquery.js").QueryOptions<Params, Key, Data>, "set">} options
	 */
	constructor(client, options) {
		// the core constructor calls `set` synchronously, before this class's fields exist
		const state = signal(CoreQuery.DEFAULT_STATE);
		super(client, { ...options, set: (value) => (state.value = value) });
		this.#state = state;
	}

	get data() {
		this.ensureFetched();
		return this.#state.value.data;
	}

	get error() {
		return this.#state.value.error;
	}

	get loading() {
		return this.#state.value.status === "loading";
	}
}

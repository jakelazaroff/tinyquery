import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { QueryClient, Query } from "./tinyquery.js";

/** Wait for pending promise callbacks to run */
const flush = () => new Promise((r) => setImmediate(r));

describe("QueryClient", () => {
	test("query resolves with data and caches it", async () => {
		const client = new QueryClient();
		assert.deepEqual(await client.query("users", async () => [1, 2, 3]), [1, 2, 3]);
		assert.deepEqual(client.obs("users").get(), { status: "success", data: [1, 2, 3] });
	});

	test("query error rejects and is captured in state", async () => {
		const client = new QueryClient();
		const err = new Error("boom");
		await assert.rejects(
			client.query("fail", async () => {
				throw err;
			}),
			(e) => e === err,
		);
		assert.deepEqual(client.obs("fail").get(), { status: "error", error: err });
	});

	test("obs returns the same observable for a key", () => {
		const client = new QueryClient();
		assert.equal(client.obs("k"), client.obs("k"));
		assert.notEqual(client.obs("k"), client.obs("other"));
	});

	test("subscribers see loading, then success, keeping previous data while loading", async () => {
		const client = new QueryClient();
		await client.query("k", async () => "first");

		/** @type {import("./tinyquery.js").QueryState[]} */
		const states = [];
		client.obs("k").subscribe((s) => states.push(s));
		await client.query("k", async () => "second");

		assert.deepEqual(states, [
			{ status: "loading", data: "first" },
			{ status: "success", data: "second" },
		]);
	});

	test("concurrent queries for the same key share one request", async () => {
		const client = new QueryClient();
		let calls = 0;
		const results = await Promise.all([client.query("k", async () => ++calls), client.query("k", async () => ++calls)]);
		assert.deepEqual(results, [1, 1]);
		assert.equal(calls, 1);
	});

	test("a key can be queried again once its previous request settles", async () => {
		const client = new QueryClient();
		let calls = 0;
		await client.query("k", async () => ++calls);
		assert.equal(await client.query("k", async () => ++calls), 2);

		await assert.rejects(
			client.query("k", async () => {
				throw new Error("nope");
			}),
		);
		assert.equal(await client.query("k", async () => ++calls), 3);
	});

	test("initialData seeds a key the first time it's used", () => {
		/** @type {string[]} */
		const requested = [];
		const client = new QueryClient({
			initialData: (key) => {
				requested.push(key);
				return key === "cached" ? "from storage" : undefined;
			},
		});

		assert.deepEqual(client.obs("cached").get(), { status: "success", data: "from storage" });
		assert.equal(client.obs("missing").get().data, undefined);
		client.obs("cached");
		assert.deepEqual(requested, ["cached", "missing"]);
	});
});

/**
 * @param {QueryClient} client
 * @param {Omit<import("./tinyquery.js").QueryOptions<any, any[], any>, "set">} options
 */
function createQuery(client, options) {
	/** @type {import("./tinyquery.js").QueryState[]} */
	const states = [];
	const query = new Query(client, { ...options, set: (s) => states.push(s) });
	return { query, states };
}

describe("Query", () => {
	test("sets the cached state on construction without fetching", async () => {
		const client = new QueryClient({ initialData: () => "cached" });
		let called = false;
		const { states } = createQuery(client, {
			params: {},
			key: () => ["k"],
			query: async () => {
				called = true;
				return "fresh";
			},
		});

		assert.deepEqual(states, [{ status: "success", data: "cached" }]);
		await flush();
		assert.equal(called, false);
	});

	test("ensureFetched fetches only once", async () => {
		const client = new QueryClient();
		let calls = 0;
		const { query, states } = createQuery(client, {
			params: {},
			key: () => ["k"],
			query: async () => ++calls,
		});

		query.ensureFetched();
		query.ensureFetched();
		await flush();

		assert.equal(calls, 1);
		assert.deepEqual(states.at(-1), { status: "success", data: 1 });
	});

	test("refetch runs the query again", async () => {
		const client = new QueryClient();
		let calls = 0;
		const { query, states } = createQuery(client, {
			params: {},
			key: () => ["k"],
			query: async () => ++calls,
		});

		await query.refetch();
		await query.refetch();

		assert.equal(calls, 2);
		assert.deepEqual(states.at(-1), { status: "success", data: 2 });
	});

	test("params setter refetches when the key changes", async () => {
		const client = new QueryClient();
		const { query, states } = createQuery(client, {
			params: { id: 1 },
			key: (p) => ["item", p.id],
			query: async (key) => `data-${key[1]}`,
		});

		query.ensureFetched();
		await flush();
		query.params = { id: 2 };
		await flush();

		assert.deepEqual(states.at(-1), { status: "success", data: "data-2" });
	});

	test("params setter skips fetch when the key is unchanged", async () => {
		const client = new QueryClient();
		let calls = 0;
		const { query } = createQuery(client, {
			params: { id: 1, name: "a" },
			key: (p) => ["item", p.id],
			query: async () => ++calls,
		});

		query.ensureFetched();
		await flush();
		query.params = { id: 1, name: "b" };
		await flush();

		assert.equal(calls, 1);
	});

	test("query error surfaces in set callback", async () => {
		const client = new QueryClient();
		const err = new Error("boom");
		const { query, states } = createQuery(client, {
			params: {},
			key: () => ["k"],
			query: async () => {
				throw err;
			},
		});

		await assert.rejects(query.refetch(), (e) => e === err);
		assert.deepEqual(states.at(-1), { status: "error", error: err });
	});

	test("dispose stops state updates", async () => {
		const client = new QueryClient();
		const { query, states } = createQuery(client, {
			params: {},
			key: () => ["k"],
			query: async () => "val",
		});

		await query.refetch();
		const countBefore = states.length;
		query[Symbol.dispose]();

		await client.query(JSON.stringify(["k"]), async () => "new-val");
		assert.equal(states.length, countBefore);
	});
});

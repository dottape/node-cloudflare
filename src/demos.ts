import { createNode } from "./index.ts";

// Single-part upload validators for the three reviewed archives. Each replica
// still requires a release marker, and readers must check the complete SHA-256.
const demos = new Map([
	// Harbour Lights
	[
		"25b385ed5b82244731740a05253db0f1c62f40dfc8cfceaaecd5493a2cef885b",
		{ bytes: 34543, etag: "2ae256ae743edd2453f91a7de26894c2" },
	],
	// Harbour Lights, illustrated
	[
		"9ba35f94046fbe17b1a7fd895fef21d00230425ec88ea16e215b316463c0eaf4",
		{ bytes: 271154, etag: "660984bb8a53d2bfeba6dea32b733432" },
	],
	// On the way home
	[
		"b3e99ddd02e0ad0f36ccd891ab975b82083e20c3379d0ef3f5e09b9ccbd493b7",
		{ bytes: 2791155, etag: "99df81ef5fe8946c96a234b6dc51b3d2" },
	],
]);

export default createNode(demos);

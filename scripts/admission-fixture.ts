// Exact bytes from https://dottape.dev/node-check.tape (silent v0.1 archive).
// Kept outside the Worker bundle. The registry checks the whole archive and its tail.
export const release = {
	sha256: "a85830d668be3f176107a77978b31df30c695c9df88f0cb465e5b6fb97c4e375",
	bytes: 427,
	etag: "4cf9c2891af3ca72191596daa0666efd",
};

export const archive = Uint8Array.from(
	atob(
		"UEsDBAoAAAAAAAAAIQDShmaILwEAAC8BAAANAAAAbWFuaWZlc3QuanNvbnsiYXNzZXRzIjp7fSwiZWRpdGlvbklkIjoiZG90dGFwZTpub2RlLWNoZWNrOjEiLCJwcm9maWxlIjoic2VsZi1jb250YWluZWQiLCJwdWJsaXNoZXIiOiJEb3RUYXBlIiwic2lkZUNhcGFjaXR5TXMiOjkwMDAwMCwic2lkZXMiOlt7Iml0ZW1zIjpbeyJkdXJhdGlvbk1zIjoxMDAwLCJraW5kIjoic2lsZW5jZSJ9XSwibGFiZWwiOiJBIn0seyJpdGVtcyI6W3siZHVyYXRpb25NcyI6MTAwMCwia2luZCI6InNpbGVuY2UifV0sImxhYmVsIjoiQiJ9XSwidGl0bGUiOiJOb2RlIGNvbm5lY3Rpdml0eSBjaGVjayIsInZlcnNpb24iOiIwLjEifVBLAQIKAAoAAAAAAAAAIQDShmaILwEAAC8BAAANAAAAAAAAAAAAAAAAAAAAAABtYW5pZmVzdC5qc29uUEsFBgAAAAABAAEAOwAAAFoBAAAAAA==",
	),
	(c) => c.charCodeAt(0),
);

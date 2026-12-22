// Route only the synthetic HTTPS API name to the existing loopback fixture.
const remote = 'https://shared-media.fixture.invalid';
const fetch = globalThis.fetch;
globalThis.fetch = (input, init) => typeof input === 'string' && input.startsWith(`${remote}/`)
    ? fetch(input.replace(remote, 'http://127.0.0.1:54329/__shared'), init) : fetch(input, init);

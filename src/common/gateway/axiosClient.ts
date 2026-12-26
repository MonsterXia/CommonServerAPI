import axios from 'axios';

export const request = axios.create({
    adapter: 'fetch',
    // Bounds each login, OAuth, credential and role-list request. Profile
    // and attendance calls retain their explicit per-request timeouts.
    timeout: 12000,
    // Workers rejects Axios's browser default cache mode before sending requests.
    fetchOptions: { cache: 'no-store' },
});

export default request;

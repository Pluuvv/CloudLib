import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = { vus: 10, duration: '3m' };

export default function () {
    const res = http.get('http://host.docker.internal:8080/books', {
        headers: { Authorization: `Bearer ${__ENV.TOKEN}` },
    });
    check(res, { 'status 200': (r) => r.status === 200 });
    sleep(1);
}
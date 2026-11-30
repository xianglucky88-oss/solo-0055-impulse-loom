// Dense two-phase simplex for small linear programs.
// Maximise c·x subject to A x <= b and x >= 0.
// Ported from the well-known KACTL LPSolver so the pre-echo solver can
// decide, exactly, whether a box of wet-retention multipliers intersects
// every protection ceiling.

const EPS = 1e-9;
const INF = 1e100;

export function solveLP(A, b, c) {
    const m = b.length;
    const n = c.length;
    if (n === 0) {
        for (let i = 0; i < m; i++) if (b[i] < -EPS) return {status: 'infeasible'};
        return {status: 'optimal', x: [], value: 0};
    }
    const B = new Int32Array(m);
    const N = new Int32Array(n + 1);
    const D = Array.from({length: m + 2}, () => new Float64Array(n + 2));

    for (let i = 0; i < m; i++) {
        for (let j = 0; j < n; j++) D[i][j] = A[i][j];
    }
    for (let i = 0; i < m; i++) {
        B[i] = n + i;
        D[i][n] = -1;
        D[i][n + 1] = b[i];
    }
    for (let j = 0; j < n; j++) {
        N[j] = j;
        D[m][j] = -c[j];
    }
    N[n] = -1;
    D[m + 1][n] = 1;

    function pivot(r, s) {
        const inv = 1 / D[r][s];
        for (let i = 0; i < m + 2; i++) {
            if (i === r) continue;
            for (let j = 0; j < n + 2; j++) {
                if (j === s) continue;
                D[i][j] -= D[r][j] * D[i][s] * inv;
            }
        }
        for (let j = 0; j < n + 2; j++) if (j !== s) D[r][j] *= inv;
        for (let i = 0; i < m + 2; i++) if (i !== r) D[i][s] *= -inv;
        D[r][s] = inv;
        const swap = B[r];
        B[r] = N[s];
        N[s] = swap;
    }

    function simplex(phase) {
        const x = phase === 1 ? m + 1 : m;
        for (;;) {
            let s = -1;
            for (let j = 0; j <= n; j++) {
                if (phase === 2 && N[j] === -1) continue;
                if (s === -1 || D[x][j] < D[x][s] - EPS ||
                    (Math.abs(D[x][j] - D[x][s]) <= EPS && N[j] < N[s])) s = j;
            }
            if (D[x][s] >= -EPS) return true;
            let r = -1;
            for (let i = 0; i < m; i++) {
                if (D[i][s] <= EPS) continue;
                if (r === -1) { r = i; continue; }
                const lhs = D[i][n + 1] / D[i][s];
                const rhs = D[r][n + 1] / D[r][s];
                if (lhs < rhs - EPS || (Math.abs(lhs - rhs) <= EPS && B[i] < B[r])) r = i;
            }
            if (r === -1) return false;
            pivot(r, s);
        }
    }

    let r = 0;
    for (let i = 1; i < m; i++) if (D[i][n + 1] < D[r][n + 1]) r = i;
    if (D[r][n + 1] < -EPS) {
        pivot(r, n);
        if (!simplex(1) || D[m + 1][n + 1] < -EPS) return {status: 'infeasible'};
        const artificial = B.indexOf(-1);
        if (artificial !== -1) {
            let s = 0;
            for (let j = 1; j <= n; j++) if (D[artificial][j] < D[artificial][s]) s = j;
            pivot(artificial, s);
        }
    }
    if (!simplex(2)) return {status: 'unbounded'};
    const x = new Float64Array(n);
    for (let i = 0; i < m; i++) if (B[i] < n) x[B[i]] = D[i][n + 1];
    return {status: 'optimal', x, value: D[m][n + 1]};
}

export {EPS, INF};

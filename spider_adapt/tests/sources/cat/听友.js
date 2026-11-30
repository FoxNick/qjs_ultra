import { Crypto, _ } from 'assets://js/lib/cat.js';

// ==================== 全局变量 ====================
let host = 'https://tingyou.fm';
let payloadKey = '';
let payloadVersion = 1;
let globalFilters = null;
const GLOBAL_HEADERS = {
    'Content-Type': 'text/plain',
    'Cookie': 'Hm_lvt_487a45d5a76f87740d9bd6c64551f918=1773642525; HMACCOUNT=F7F67C2959E8AB2A; dfp=f-c28yk:f-beySMhncWik00RRTEj1W5bkr5R199754vHnMRmyfLrLVuwDbZIGIPawRKmoc8HvFT65gTyzFaolT1DEAruvqP390MUp4OHMQX86bv0ovmJrXmbc4Z/QK/oZSWaRy545d2Pkdc5ZIRUduUlqjLHc93dQirghO6+gjgzIxdw9S53cbwiNbxF01yQlPHGVV0bJGRVhOlkvPwwXS+pVzj3kYj+aZh3f57iN9i+ggyQFa4PcEkU04rPvGbwHCpdw9tRH6z3pudw+5lXRJ4t2FHRjOOA==; session=jqZIg1ujkiWpmhBFWtEXbjVi8BrP3eyGorZVqA%3D%3D; Hm_lpvt_487a45d5a76f87740d9bd6c64551f918=1773662413',
    'Authorization': 'Bearer gAAAAABpt_DLga3agvoTRwDxObAfXtHnpm2BDaPqvHleTUAXQ3yKOW_5x5RP0yjBzj48bitnXLJVWc3DMorTw3ZEteByM0e5SSlHkWrLkGlxrJQzxkxVPxaNR5EkMfczmYmJ0U_ebeKZLhVcQLdGb9XvpF0N_GqYA7Cmnhd3vP9owb9d8PyCZeuv7WyRYe2pwevF-8W5g0niMI3aKQl0Bz9n10NNrlHoeRMUTsCH1SR6NtLBJTzrR-B16ifp6sx_PyKfCQiZchnLlCoi-Jm3vswpYmDVr_zo4A==',
    'User-Agent': 'Mozilla/5.0 (Linux; Android 12; ALN-AL00 Build/HUAWEIALN-AL00; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/114.0.5735.196 Mobile Safari/537.36',
    'Referer': 'https://tingyou.fm/'
};

// ==================== 从 111.txt 复制的加密库 ====================
function wo(e, t = new Uint8Array(4), n = 0) {
    t[n + 0] = e >>> 0;
    t[n + 1] = e >>> 8;
    t[n + 2] = e >>> 16;
    t[n + 3] = e >>> 24;
    return t;
}
function _o(e, t = new Uint8Array(8), n = 0) {
    wo(e >>> 0, t, n);
    wo(e / 4294967296 >>> 0, t, n + 4);
    return t;
}
function xo(e) {
    for (let t = 0; t < e.length; t++) e[t] = 0;
    return e;
}
function Co(e, t, n) {
    if (32 !== n.length) throw new Error("ChaCha: key size must be 32 bytes");
    let a = 1634760805,
        o = 857760878,
        r = 2036477234,
        s = 1797285236,
        i = n[3] << 24 | n[2] << 16 | n[1] << 8 | n[0],
        l = n[7] << 24 | n[6] << 16 | n[5] << 8 | n[4],
        c = n[11] << 24 | n[10] << 16 | n[9] << 8 | n[8],
        u = n[15] << 24 | n[14] << 16 | n[13] << 8 | n[12],
        d = n[19] << 24 | n[18] << 16 | n[17] << 8 | n[16],
        f = n[23] << 24 | n[22] << 16 | n[21] << 8 | n[20],
        v = n[27] << 24 | n[26] << 16 | n[25] << 8 | n[24],
        p = n[31] << 24 | n[30] << 16 | n[29] << 8 | n[28],
        h = t[3] << 24 | t[2] << 16 | t[1] << 8 | t[0],
        m = t[7] << 24 | t[6] << 16 | t[5] << 8 | t[4],
        y = t[11] << 24 | t[10] << 16 | t[9] << 8 | t[8],
        g = t[15] << 24 | t[14] << 16 | t[13] << 8 | t[12],
        k = a,
        b = o,
        w = r,
        _ = s,
        x = i,
        C = l,
        L = c,
        S = u,
        A = d,
        M = f,
        D = v,
        I = p,
        E = h,
        P = m,
        T = y,
        j = g;
    for (let R = 0; R < 20; R += 2) k = k + x | 0, E ^= k, E = E >>> 16 | E << 16, A = A + E | 0, x ^= A, x = x >>> 20 | x << 12, b = b + C | 0, P ^= b, P = P >>> 16 | P << 16, M = M + P | 0, C ^= M, C = C >>> 20 | C << 12, w = w + L | 0, T ^= w, T = T >>> 16 | T << 16, D = D + T | 0, L ^= D, L = L >>> 20 | L << 12, _ = _ + S | 0, j ^= _, j = j >>> 16 | j << 16, I = I + j | 0, S ^= I, S = S >>> 20 | S << 12, w = w + L | 0, T ^= w, T = T >>> 24 | T << 8, D = D + T | 0, L ^= D, L = L >>> 25 | L << 7, _ = _ + S | 0, j ^= _, j = j >>> 24 | j << 8, I = I + j | 0, S ^= I, S = S >>> 25 | S << 7, b = b + C | 0, P ^= b, P = P >>> 24 | P << 8, M = M + P | 0, C ^= M, C = C >>> 25 | C << 7, k = k + x | 0, E ^= k, E = E >>> 24 | E << 8, A = A + E | 0, x ^= A, x = x >>> 25 | x << 7, k = k + C | 0, j ^= k, j = j >>> 16 | j << 16, D = D + j | 0, C ^= D, C = C >>> 20 | C << 12, b = b + L | 0, E ^= b, E = E >>> 16 | E << 16, I = I + E | 0, L ^= I, L = L >>> 20 | L << 12, w = w + S | 0, P ^= w, P = P >>> 16 | P << 16, A = A + P | 0, S ^= A, S = S >>> 20 | S << 12, _ = _ + x | 0, T ^= _, T = T >>> 16 | T << 16, M = M + T | 0, x ^= M, x = x >>> 20 | x << 12, w = w + S | 0, P ^= w, P = P >>> 24 | P << 8, A = A + P | 0, S ^= A, S = S >>> 25 | S << 7, _ = _ + x | 0, T ^= _, T = T >>> 24 | T << 8, M = M + T | 0, x ^= M, x = x >>> 25 | x << 7, b = b + L | 0, E ^= b, E = E >>> 24 | E << 8, I = I + E | 0, L ^= I, L = L >>> 25 | L << 7, k = k + C | 0, j ^= k, j = j >>> 24 | j << 8, D = D + j | 0, C ^= D, C = C >>> 25 | C << 7;
    wo(k + a | 0, e, 0), wo(b + o | 0, e, 4), wo(w + r | 0, e, 8), wo(_ + s | 0, e, 12), wo(x + i | 0, e, 16), wo(C + l | 0, e, 20), wo(L + c | 0, e, 24), wo(S + u | 0, e, 28), wo(A + d | 0, e, 32), wo(M + f | 0, e, 36), wo(D + v | 0, e, 40), wo(I + p | 0, e, 44), wo(E + h | 0, e, 48), wo(P + m | 0, e, 52), wo(T + y | 0, e, 56), wo(j + g | 0, e, 60);
}
function Lo(e, t, n, a, o = 0) {
    if (32 !== e.length) throw new Error("ChaCha: key size must be 32 bytes");
    if (a.length < n.length) throw new Error("ChaCha: destination is shorter than source");
    let r, s;
    if (0 === o) {
        if (8 !== t.length && 12 !== t.length) throw new Error("ChaCha nonce must be 8 or 12 bytes");
        r = new Uint8Array(16);
        s = r.length - t.length;
        r.set(t, s);
    } else {
        if (16 !== t.length) throw new Error("ChaCha nonce with counter must be 16 bytes");
        r = t;
        s = o;
    }
    const i = new Uint8Array(64);
    for (let l = 0; l < n.length; l += 64) {
        Co(i, r, e);
        for (let e = l; e < l + 64 && e < n.length; e++) a[e] = n[e] ^ i[e - l];
        Ao(r, 0, s);
    }
    return xo(i), 0 === o && xo(r), a;
}
function So(e, t, n, a = 0) {
    return xo(n), Lo(e, t, n, n, a);
}
function Ao(e, t, n) {
    let a = 1;
    for (; n--;) a = a + (255 & e[t]) | 0, e[t] = 255 & a, a >>>= 8, t++;
    if (a > 0) throw new Error("ChaCha: counter overflow");
}
function Mo(e, t, n) {
    let a = 1634760805,
        o = 857760878,
        r = 2036477234,
        s = 1797285236,
        i = e[3] << 24 | e[2] << 16 | e[1] << 8 | e[0],
        l = e[7] << 24 | e[6] << 16 | e[5] << 8 | e[4],
        c = e[11] << 24 | e[10] << 16 | e[9] << 8 | e[8],
        u = e[15] << 24 | e[14] << 16 | e[13] << 8 | e[12],
        d = e[19] << 24 | e[18] << 16 | e[17] << 8 | e[16],
        f = e[23] << 24 | e[22] << 16 | e[21] << 8 | e[20],
        v = e[27] << 24 | e[26] << 16 | e[25] << 8 | e[24],
        p = e[31] << 24 | e[30] << 16 | e[29] << 8 | e[28],
        h = t[3] << 24 | t[2] << 16 | t[1] << 8 | t[0],
        m = t[7] << 24 | t[6] << 16 | t[5] << 8 | t[4],
        y = t[11] << 24 | t[10] << 16 | t[9] << 8 | t[8],
        g = t[15] << 24 | t[14] << 16 | t[13] << 8 | t[12];
    for (let k = 0; k < 20; k += 2) a = a + i | 0, h ^= a, h = h >>> 16 | h << 16, d = d + h | 0, i ^= d, i = i >>> 20 | i << 12, o = o + l | 0, m ^= o, m = m >>> 16 | m << 16, f = f + m | 0, l ^= f, l = l >>> 20 | l << 12, r = r + c | 0, y ^= r, y = y >>> 16 | y << 16, v = v + y | 0, c ^= v, c = c >>> 20 | c << 12, s = s + u | 0, g ^= s, g = g >>> 16 | g << 16, p = p + g | 0, u ^= p, u = u >>> 20 | u << 12, r = r + c | 0, y ^= r, y = y >>> 24 | y << 8, v = v + y | 0, c ^= v, c = c >>> 25 | c << 7, s = s + u | 0, g ^= s, g = g >>> 24 | g << 8, p = p + g | 0, u ^= p, u = u >>> 25 | u << 7, o = o + l | 0, m ^= o, m = m >>> 24 | m << 8, f = f + m | 0, l ^= f, l = l >>> 25 | l << 7, a = a + i | 0, h ^= a, h = h >>> 24 | h << 8, d = d + h | 0, i ^= d, i = i >>> 25 | i << 7, a = a + l | 0, g ^= a, g = g >>> 16 | g << 16, v = v + g | 0, l ^= v, l = l >>> 20 | l << 12, o = o + c | 0, h ^= o, h = h >>> 16 | h << 16, p = p + h | 0, c ^= p, c = c >>> 20 | c << 12, r = r + u | 0, m ^= r, m = m >>> 16 | m << 16, d = d + m | 0, u ^= d, u = u >>> 20 | u << 12, s = s + i | 0, y ^= s, y = y >>> 16 | y << 16, f = f + y | 0, i ^= f, i = i >>> 20 | i << 12, r = r + u | 0, m ^= r, m = m >>> 24 | m << 8, d = d + m | 0, u ^= d, u = u >>> 25 | u << 7, s = s + i | 0, y ^= s, y = y >>> 24 | y << 8, f = f + y | 0, i ^= f, i = i >>> 25 | i << 7, o = o + c | 0, h ^= o, h = h >>> 24 | h << 8, p = p + h | 0, c ^= p, c = c >>> 25 | c << 7, a = a + l | 0, g ^= a, g = g >>> 24 | g << 8, v = v + g | 0, l ^= v, l = l >>> 25 | l << 7;
    return wo(a, n, 0), wo(o, n, 4), wo(r, n, 8), wo(s, n, 12), wo(h, n, 16), wo(m, n, 20), wo(y, n, 24), wo(g, n, 28), n;
}
class Do {
    digestLength = 16;
    _buffer = new Uint8Array(16);
    _r = new Uint16Array(10);
    _h = new Uint16Array(10);
    _pad = new Uint16Array(8);
    _leftover = 0;
    _fin = 0;
    _finished = !1;
    constructor(e) {
        let t = e[0] | e[1] << 8;
        this._r[0] = 8191 & t;
        let n = e[2] | e[3] << 8;
        this._r[1] = 8191 & (t >>> 13 | n << 3);
        let a = e[4] | e[5] << 8;
        this._r[2] = 7939 & (n >>> 10 | a << 6);
        let o = e[6] | e[7] << 8;
        this._r[3] = 8191 & (a >>> 7 | o << 9);
        let r = e[8] | e[9] << 8;
        this._r[4] = 255 & (o >>> 4 | r << 12);
        this._r[5] = r >>> 1 & 8190;
        let s = e[10] | e[11] << 8;
        this._r[6] = 8191 & (r >>> 14 | s << 2);
        let i = e[12] | e[13] << 8;
        this._r[7] = 8065 & (s >>> 11 | i << 5);
        let l = e[14] | e[15] << 8;
        this._r[8] = 8191 & (i >>> 8 | l << 8);
        this._r[9] = l >>> 5 & 127;
        this._pad[0] = e[16] | e[17] << 8;
        this._pad[1] = e[18] | e[19] << 8;
        this._pad[2] = e[20] | e[21] << 8;
        this._pad[3] = e[22] | e[23] << 8;
        this._pad[4] = e[24] | e[25] << 8;
        this._pad[5] = e[26] | e[27] << 8;
        this._pad[6] = e[28] | e[29] << 8;
        this._pad[7] = e[30] | e[31] << 8;
    }
    _blocks(e, t, n) {
        let a = this._fin ? 0 : 2048,
            o = this._h[0],
            r = this._h[1],
            s = this._h[2],
            i = this._h[3],
            l = this._h[4],
            c = this._h[5],
            u = this._h[6],
            d = this._h[7],
            f = this._h[8],
            v = this._h[9],
            p = this._r[0],
            h = this._r[1],
            m = this._r[2],
            y = this._r[3],
            g = this._r[4],
            k = this._r[5],
            b = this._r[6],
            w = this._r[7],
            _ = this._r[8],
            x = this._r[9];
        for (; n >= 16;) {
            let C = e[t + 0] | e[t + 1] << 8;
            o += 8191 & C;
            let L = e[t + 2] | e[t + 3] << 8;
            r += 8191 & (C >>> 13 | L << 3);
            let S = e[t + 4] | e[t + 5] << 8;
            s += 8191 & (L >>> 10 | S << 6);
            let A = e[t + 6] | e[t + 7] << 8;
            i += 8191 & (S >>> 7 | A << 9);
            let M = e[t + 8] | e[t + 9] << 8;
            l += 8191 & (A >>> 4 | M << 12), c += M >>> 1 & 8191;
            let D = e[t + 10] | e[t + 11] << 8;
            u += 8191 & (M >>> 14 | D << 2);
            let I = e[t + 12] | e[t + 13] << 8;
            d += 8191 & (D >>> 11 | I << 5);
            let E = e[t + 14] | e[t + 15] << 8;
            f += 8191 & (I >>> 8 | E << 8), v += E >>> 5 | a;
            let P = 0,
                T = P;
            T += o * p, T += r * (5 * x), T += s * (5 * _), T += i * (5 * w), T += l * (5 * b), P = T >>> 13, T &= 8191, T += c * (5 * k), T += u * (5 * g), T += d * (5 * y), T += f * (5 * m), T += v * (5 * h), P += T >>> 13, T &= 8191;
            let j = P;
            j += o * h, j += r * p, j += s * (5 * x), j += i * (5 * _), j += l * (5 * w), P = j >>> 13, j &= 8191, j += c * (5 * b), j += u * (5 * k), j += d * (5 * g), j += f * (5 * y), j += v * (5 * m), P += j >>> 13, j &= 8191;
            let R = P;
            R += o * m, R += r * h, R += s * p, R += i * (5 * x), R += l * (5 * _), P = R >>> 13, R &= 8191, R += c * (5 * w), R += u * (5 * b), R += d * (5 * k), R += f * (5 * g), R += v * (5 * y), P += R >>> 13, R &= 8191;
            let B = P;
            B += o * y, B += r * m, B += s * h, B += i * p, B += l * (5 * x), P = B >>> 13, B &= 8191, B += c * (5 * _), B += u * (5 * w), B += d * (5 * b), B += f * (5 * k), B += v * (5 * g), P += B >>> 13, B &= 8191;
            let O = P;
            O += o * g, O += r * y, O += s * m, O += i * h, O += l * p, P = O >>> 13, O &= 8191, O += c * (5 * x), O += u * (5 * _), O += d * (5 * w), O += f * (5 * b), O += v * (5 * k), P += O >>> 13, O &= 8191;
            let U = P;
            U += o * k, U += r * g, U += s * y, U += i * m, U += l * h, P = U >>> 13, U &= 8191, U += c * p, U += u * (5 * x), U += d * (5 * _), U += f * (5 * w), U += v * (5 * b), P += U >>> 13, U &= 8191;
            let N = P;
            N += o * b, N += r * k, N += s * g, N += i * y, N += l * m, P = N >>> 13, N &= 8191, N += c * h, N += u * p, N += d * (5 * x), N += f * (5 * _), N += v * (5 * w), P += N >>> 13, N &= 8191;
            let H = P;
            H += o * w, H += r * b, H += s * k, H += i * g, H += l * y, P = H >>> 13, H &= 8191, H += c * m, H += u * h, H += d * p, H += f * (5 * x), H += v * (5 * _), P += H >>> 13, H &= 8191;
            let W = P;
            W += o * _, W += r * w, W += s * b, W += i * k, W += l * g, P = W >>> 13, W &= 8191, W += c * y, W += u * m, W += d * h, W += f * p, W += v * (5 * x), P += W >>> 13, W &= 8191;
            let V = P;
            V += o * x, V += r * _, V += s * w, V += i * b, V += l * k, P = V >>> 13, V &= 8191, V += c * g, V += u * y, V += d * m, V += f * h, V += v * p, P += V >>> 13, V &= 8191, P = (P << 2) + P | 0, P = P + T | 0, T = 8191 & P, P >>>= 13, j += P, o = T, r = j, s = R, i = B, l = O, c = U, u = N, d = H, f = W, v = V, t += 16, n -= 16;
        }
        this._h[0] = o, this._h[1] = r, this._h[2] = s, this._h[3] = i, this._h[4] = l, this._h[5] = c, this._h[6] = u, this._h[7] = d, this._h[8] = f, this._h[9] = v;
    }
    finish(e, t = 0) {
        const n = new Uint16Array(10);
        let a, o, r, s;
        if (this._leftover) {
            for (s = this._leftover, this._buffer[s++] = 1; s < 16; s++) this._buffer[s] = 0;
            this._fin = 1, this._blocks(this._buffer, 0, 16);
        }
        for (a = this._h[1] >>> 13, this._h[1] &= 8191, s = 2; s < 10; s++) this._h[s] += a, a = this._h[s] >>> 13, this._h[s] &= 8191;
        for (this._h[0] += 5 * a, a = this._h[0] >>> 13, this._h[0] &= 8191, this._h[1] += a, a = this._h[1] >>> 13, this._h[1] &= 8191, this._h[2] += a, n[0] = this._h[0] + 5, a = n[0] >>> 13, n[0] &= 8191, s = 1; s < 10; s++) n[s] = this._h[s] + a, a = n[s] >>> 13, n[s] &= 8191;
        for (n[9] -= 8192, o = (1 ^ a) - 1, s = 0; s < 10; s++) n[s] &= o;
        for (o = ~o, s = 0; s < 10; s++) this._h[s] = this._h[s] & o | n[s];
        for (this._h[0] = 65535 & (this._h[0] | this._h[1] << 13), this._h[1] = 65535 & (this._h[1] >>> 3 | this._h[2] << 10), this._h[2] = 65535 & (this._h[2] >>> 6 | this._h[3] << 7), this._h[3] = 65535 & (this._h[3] >>> 9 | this._h[4] << 4), this._h[4] = 65535 & (this._h[4] >>> 12 | this._h[5] << 1 | this._h[6] << 14), this._h[5] = 65535 & (this._h[6] >>> 2 | this._h[7] << 11), this._h[6] = 65535 & (this._h[7] >>> 5 | this._h[8] << 8), this._h[7] = 65535 & (this._h[8] >>> 8 | this._h[9] << 5), r = this._h[0] + this._pad[0], this._h[0] = 65535 & r, s = 1; s < 8; s++) r = (this._h[s] + this._pad[s] | 0) + (r >>> 16) | 0, this._h[s] = 65535 & r;
        return e[t + 0] = this._h[0] >>> 0, e[t + 1] = this._h[0] >>> 8, e[t + 2] = this._h[1] >>> 0, e[t + 3] = this._h[1] >>> 8, e[t + 4] = this._h[2] >>> 0, e[t + 5] = this._h[2] >>> 8, e[t + 6] = this._h[3] >>> 0, e[t + 7] = this._h[3] >>> 8, e[t + 8] = this._h[4] >>> 0, e[t + 9] = this._h[4] >>> 8, e[t + 10] = this._h[5] >>> 0, e[t + 11] = this._h[5] >>> 8, e[t + 12] = this._h[6] >>> 0, e[t + 13] = this._h[6] >>> 8, e[t + 14] = this._h[7] >>> 0, e[t + 15] = this._h[7] >>> 8, this._finished = !0, this;
    }
    update(e) {
        let t, n = 0,
            a = e.length;
        if (this._leftover) {
            t = 16 - this._leftover, t > a && (t = a);
            for (let a = 0; a < t; a++) this._buffer[this._leftover + a] = e[n + a];
            if (a -= t, n += t, this._leftover += t, this._leftover < 16) return this;
            this._blocks(this._buffer, 0, 16), this._leftover = 0;
        }
        if (a >= 16 && (t = a - a % 16, this._blocks(e, n, t), n += t, a -= t), a) {
            for (let t = 0; t < a; t++) this._buffer[this._leftover + t] = e[n + t];
            this._leftover += a;
        }
        return this;
    }
    digest() {
        if (this._finished) throw new Error("Poly1305 was finished");
        let e = new Uint8Array(16);
        return this.finish(e), e;
    }
    clean() {
        return xo(this._buffer), xo(this._r), xo(this._h), xo(this._pad), this._leftover = 0, this._fin = 0, this._finished = !0, this;
    }
}
const Io = new Uint8Array(16);
class Eo {
    nonceLength = 12;
    tagLength = 16;
    _key;
    constructor(e) {
        if (32 !== e.length) throw new Error("ChaCha20Poly1305 needs 32-byte key");
        this._key = new Uint8Array(e);
    }
    seal(e, t, n, a) {
        if (e.length > 16) throw new Error("ChaCha20Poly1305: incorrect nonce length");
        const o = new Uint8Array(16);
        o.set(e, o.length - e.length);
        const r = new Uint8Array(32);
        So(this._key, o, r, 4);
        const s = t.length + this.tagLength;
        let i;
        if (a) {
            if (a.length !== s) throw new Error("ChaCha20Poly1305: incorrect destination length");
            i = a;
        } else i = new Uint8Array(s);
        return Lo(this._key, o, t, i, 4), this._authenticate(i.subarray(i.length - this.tagLength, i.length), r, i.subarray(0, i.length - this.tagLength), n), xo(o), i;
    }
    open(e, t, n, a) {
        if (e.length > 16) throw new Error("ChaCha20Poly1305: incorrect nonce length");
        if (t.length < this.tagLength) return null;
        const o = new Uint8Array(16);
        o.set(e, o.length - e.length);
        const r = new Uint8Array(32);
        So(this._key, o, r, 4);
        const s = new Uint8Array(this.tagLength);
        const receivedTag = t.subarray(t.length - this.tagLength, t.length);
        this._authenticate(s, r, t.subarray(0, t.length - this.tagLength), n);
        for (let idx = 0; idx < 16; idx++) if (s[idx] !== receivedTag[idx]) return null;
        const c = t.length - this.tagLength;
        let u = a ? a : new Uint8Array(c);
        return Lo(this._key, o, t.subarray(0, t.length - this.tagLength), u, 4), xo(o), u;
    }
    clean() {
        return xo(this._key), this;
    }
    _authenticate(e, t, n, a) {
        const o = new Do(t);
        a && (o.update(a), a.length % 16 > 0 && o.update(Io.subarray(a.length % 16)));
        o.update(n);
        n.length % 16 > 0 && o.update(Io.subarray(n.length % 16));
        const r = new Uint8Array(8);
        a && _o(a.length, r);
        o.update(r);
        _o(n.length, r);
        o.update(r);
        const s = o.digest();
        for (let i = 0; i < s.length; i++) e[i] = s[i];
        o.clean(), xo(s), xo(r);
    }
}
class Po {
    nonceLength = 24;
    tagLength = 16;
    _key;
    constructor(e) {
        if (32 !== e.length) throw new Error("ChaCha20Poly1305 needs 32-byte key");
        this._key = new Uint8Array(e);
    }
    seal(e, t, n, a) {
        if (24 !== e.length) throw new Error("XChaCha20Poly1305: incorrect nonce length");
        const o = Mo(this._key, e.subarray(0, 16), new Uint8Array(32)),
            r = new Uint8Array(12);
        r.set(e.subarray(16), 4);
        const s = new Eo(o),
            i = s.seal(r, t, n, a);
        return xo(o), xo(r), s.clean(), i;
    }
    open(e, t, n, a) {
        if (24 !== e.length) throw new Error("XChaCha20Poly1305: incorrect nonce length");
        if (t.length < this.tagLength) return null;
        const o = Mo(this._key, e.subarray(0, 16), new Uint8Array(32));
        const r = new Uint8Array(12);
        r.set(e.subarray(16), 4);
        const s = new Eo(o);
        const result = s.open(r, t, n, a);
        return xo(o), xo(r), s.clean(), result;
    }
    clean() {
        return xo(this._key), this;
    }
}
const To = {
    encryptRequest: async function(e, t, n = 1) {
        if (32 !== t.length) throw new Error("密钥长度必须为32字节");
        const a = new Uint8Array(12);
        globalThis.crypto.getRandomValues(a);
        const o = { name: "AES-GCM", iv: a },
            r = await crypto.subtle.importKey("raw", t, "AES-GCM", !1, ["encrypt"]),
            s = new Uint8Array(await crypto.subtle.encrypt(o, r, e));
        2 === n && function(e) {
            for (let t = 0, n = e.length - 1; t < n; t++, n--) {
                const a = e[t];
                e[t] = e[n], e[n] = a;
            }
        }(s);
        const i = new Uint8Array(1 + a.length + s.length);
        return i[0] = 2 === n ? 2 : 1, i.set(a, 1), i.set(s, 1 + a.length), i;
    },
    decryptResponse: function(e, t, n = 1) {
        if (32 !== t.length) throw new Error("密钥长度必须为32字节");
        if (e.length < 41) throw new Error("密文长度不足");
        const a = e[0],
            o = e.subarray(1, 25),
            r = e.subarray(25),
            s = 2 === a ? r.slice().reverse() : r,
            i = new Po(t).open(o, s);
        if (!i) throw new Error("认证失败");
        return i;
    }
};

// ==================== UTF-8 编解码 ====================
function utf8Encode(str) {
    if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(str);
    }
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
        let code = str.charCodeAt(i);
        if (code < 0x80) {
            bytes.push(code);
        } else if (code < 0x800) {
            bytes.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
        } else if (code < 0xD800 || code >= 0xE000) {
            bytes.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
        } else {
            i++;
            let nextCode = str.charCodeAt(i);
            let surrogateCode = ((code & 0x3FF) << 10) + (nextCode & 0x3FF) + 0x10000;
            bytes.push(
                0xF0 | (surrogateCode >> 18),
                0x80 | ((surrogateCode >> 12) & 0x3F),
                0x80 | ((surrogateCode >> 6) & 0x3F),
                0x80 | (surrogateCode & 0x3F)
            );
        }
    }
    return new Uint8Array(bytes);
}
function utf8Decode(bytes) {
    if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8').decode(bytes);
    }
    let str = '';
    let i = 0;
    while (i < bytes.length) {
        let byte1 = bytes[i++];
        if (byte1 < 0x80) {
            str += String.fromCharCode(byte1);
        } else if (byte1 >= 0xC0 && byte1 < 0xE0) {
            let byte2 = bytes[i++];
            str += String.fromCharCode(((byte1 & 0x1F) << 6) | (byte2 & 0x3F));
        } else if (byte1 >= 0xE0 && byte1 < 0xF0) {
            let byte2 = bytes[i++];
            let byte3 = bytes[i++];
            str += String.fromCharCode(((byte1 & 0x0F) << 12) | ((byte2 & 0x3F) << 6) | (byte3 & 0x3F));
        } else if (byte1 >= 0xF0 && byte1 < 0xF8) {
            let byte2 = bytes[i++];
            let byte3 = bytes[i++];
            let byte4 = bytes[i++];
            let codePoint = ((byte1 & 0x07) << 18) | ((byte2 & 0x3F) << 12) | ((byte3 & 0x3F) << 6) | (byte4 & 0x3F);
            if (codePoint > 0xFFFF) {
                codePoint -= 0x10000;
                str += String.fromCharCode(0xD800 | (codePoint >> 10), 0xDC00 | (codePoint & 0x3FF));
            } else {
                str += String.fromCharCode(codePoint);
            }
        } else {
            str += String.fromCharCode(byte1);
        }
    }
    return str;
}

// ==================== 工具函数 ====================
function hexToBytes(hex) {
    hex = hex.replace(/[^0-9a-fA-F]/g, '');
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
        bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
    }
    return bytes;
}
function bytesToHex(bytes) {
    return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}
function decryptXChaCha20Poly1305(keyHex, encryptedHex) {
    keyHex = keyHex.replace(/[^0-9a-fA-F]/g, '');
    const encrypted = hexToBytes(encryptedHex);
    const masterKey = hexToBytes(keyHex);
    if (masterKey.length !== 32) throw new Error('密钥长度必须为32字节');
    const plaintext = To.decryptResponse(encrypted, masterKey);
    return plaintext;
}
async function encryptRequestParam(keyHex, plaintextBytes, version = 1) {
    const masterKey = hexToBytes(keyHex);
    const cipherBytes = await To.encryptRequest(plaintextBytes, masterKey, version);
    return bytesToHex(cipherBytes);
}
async function decryptAESGCM(keyHex, encryptedHex) {
    const key = hexToBytes(keyHex);
    if (key.length !== 32) throw new Error('密钥长度必须为32字节');
    const encrypted = hexToBytes(encryptedHex);
    if (encrypted.length < 13) throw new Error('密文长度不足');
    const version = encrypted[0];
    if (version !== 1 && version !== 2) throw new Error('不支持的版本');
    const iv = encrypted.slice(1, 13);
    let ciphertext = encrypted.slice(13);
    if (version === 2) {
        const reversed = new Uint8Array(ciphertext.length);
        for (let i = 0; i < ciphertext.length; i++) {
            reversed[i] = ciphertext[ciphertext.length - 1 - i];
        }
        ciphertext = reversed;
    }
    const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'AES-GCM' }, false, ['decrypt']);
    try {
        const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, cryptoKey, ciphertext);
        return new Uint8Array(plaintext);
    } catch (e) {
        throw new Error('AES-GCM 解密失败: ' + e.message);
    }
}

// ==================== 业务函数 ====================
async function init(cfg) {
    if (cfg.ext && cfg.ext.startsWith('http')) {
        host = cfg.ext.trim().replace(/\/$/, '');
    }
    try {
        const resp = await req(`${host}/api/payload`);
        const data = JSON.parse(resp.content);
        if (data.payload && data.payload.key) {
            payloadKey = data.payload.key;
            payloadVersion = data.payload.version || 1;
        }
    } catch (e) {}
}

async function home(filter) {
    try {
        if (!host || !payloadKey) {
            return JSON.stringify({ class: [], filters: {} });
        }
        const filterResp = await req(`${host}/api/filters`);
        const filterData = JSON.parse(filterResp.content);
        if (!filterData.payload) {
            return JSON.stringify({ class: [], filters: {} });
        }
        const filterDecrypted = decryptXChaCha20Poly1305(payloadKey, filterData.payload);
        const filterJson = JSON.parse(utf8Decode(filterDecrypted));
        globalFilters = filterJson;
        const classes = [];
        if (filterJson.categories && Array.isArray(filterJson.categories)) {
            filterJson.categories.forEach(category => {
                if (category.types && Array.isArray(category.types)) {
                    category.types.forEach(type => {
                        classes.push({ type_id: type.id.toString(), type_name: type.name });
                    });
                }
            });
        }
        const globalFilterItems = [];
        if (filterJson.sorts && filterJson.sorts.length) {
            globalFilterItems.push({
                key: "sort",
                name: "排序",
                init: filterJson.sorts[0].key,
                value: filterJson.sorts.map(s => ({ n: s.name, v: s.key }))
            });
        }
        if (filterJson.statuses && filterJson.statuses.length) {
            globalFilterItems.push({
                key: "status",
                name: "状态",
                init: "",
                value: [{ n: "全部", v: "" }, ...filterJson.statuses.map(s => ({ n: s.name, v: s.key.toString() }))]
            });
        }
        const filters = {};
        if (globalFilterItems.length) {
            classes.forEach(cls => { filters[cls.type_id] = globalFilterItems.map(item => ({ ...item })); });
        }
        return JSON.stringify({ class: classes, filters: filters });
    } catch (e) {
        return JSON.stringify({ class: [], filters: {} });
    }
}

async function homeVod() {
    try {
        if (!host || !payloadKey) {
            return JSON.stringify({ list: [] });
        }
        const resp = await req(`${host}/api/rank`);
        const data = JSON.parse(resp.content);
        if (!data.payload) {
            return JSON.stringify({ list: [] });
        }
        const decrypted = decryptXChaCha20Poly1305(payloadKey, data.payload);
        const json = JSON.parse(utf8Decode(decrypted));
        const videos = [];
        if (json.click && json.click.day && Array.isArray(json.click.day)) {
            json.click.day.forEach(item => {
                videos.push({
                    vod_id: item.id.toString(),
                    vod_name: item.title,
                    vod_pic: item.cover_url,
                    vod_remarks: item.scores?.toString() || ''
                });
            });
        }
        return JSON.stringify({ list: videos });
    } catch (e) {
        return JSON.stringify({ list: [] });
    }
}

async function category(tid, pg, filter, extend) {
    try {
        if (!host || !payloadKey) {
            return JSON.stringify({ list: [], page: 1, pagecount: 1, total: 0 });
        }
        let pageNum = parseInt(pg) || 1;
        if (pageNum < 1) pageNum = 1;
        const url = `${host}/api/category_page/types/${tid}/popular/p${pageNum}`;
        const resp = await req(url);
        const data = JSON.parse(resp.content);
        if (!data.payload) {
            return JSON.stringify({ list: [], page: pageNum, pagecount: 1, total: 0 });
        }
        const decrypted = decryptXChaCha20Poly1305(payloadKey, data.payload);
        const json = JSON.parse(utf8Decode(decrypted));
        const items = json.data || [];
        const currentPage = json.page || pageNum;
        const totalPages = json.pages || 1;
        const total = json.total || (totalPages * items.length) || 9999;
        const videos = items.map(item => ({
            vod_id: item.id?.toString() || '',
            vod_name: item.title || '',
            vod_pic: item.cover_url || '',
            vod_remarks: item.count?.toString() || ''
        }));
        return JSON.stringify({ list: videos, page: currentPage, pagecount: totalPages, total: total });
    } catch (e) {
        return JSON.stringify({ list: [], page: 1, pagecount: 1, total: 0 });
    }
}

async function search(wd, quick, pg) {
    try {
        if (!host || !payloadKey) {
            return JSON.stringify({ list: [], pagecount: 1, page: parseInt(pg) || 1 });
        }
        
        const pageNum = parseInt(pg) || 1;
        
        const requestData = { 
            "keyword": wd, 
            "page": pageNum, 
            "sort_by": "updated_at", 
            "sort_order": "desc" 
        };
        
        const paramStr = JSON.stringify(requestData);
        const paramBytes = utf8Encode(paramStr);
        const encryptedParam = await encryptRequestParam(payloadKey, paramBytes, payloadVersion);
        
        const headers = {
            ...GLOBAL_HEADERS,
            'X-Payload-Version': String(payloadVersion)
        };
        
        const resp = await req(`${host}/api/search`, {
            method: 'POST',
            headers: headers,
            body: encryptedParam,
            _cipher: false
        });
        
        let respData;
        try {
            respData = JSON.parse(resp.content);
        } catch (e) {
            return JSON.stringify({ list: [], pagecount: 1, page: pageNum });
        }
        
        if (!respData.payload) {
            return JSON.stringify({ list: [], pagecount: 1, page: pageNum });
        }
        
        const decrypted = decryptXChaCha20Poly1305(payloadKey, respData.payload);
        const text = utf8Decode(decrypted);
        const searchResult = JSON.parse(text);
        
        const items = searchResult.results || [];
        const currentPage = pageNum;
        const totalPages = 1;
        const total = searchResult.total || 0;
        
        const videos = items.map(item => ({
            vod_id: item.id?.toString() || '',
            vod_name: item.title || '',
            vod_pic: item.cover_url || '',
            vod_remarks: item.count?.toString() || ''
        }));
        
        return JSON.stringify({ 
            list: videos, 
            page: currentPage, 
            pagecount: totalPages, 
            total: total 
        });
        
    } catch (e) {
        return JSON.stringify({ list: [], pagecount: 1, page: parseInt(pg) || 1 });
    }
}


async function detail(id) {
    try {
        if (!host || !payloadKey) {
            return JSON.stringify({ list: [] });
        }
        const infoUrl = `${host}/api/album_detail/${id}`;
        const infoResp = await req(infoUrl);
        const infoData = JSON.parse(infoResp.content);
        if (!infoData.payload) {
            return JSON.stringify({ list: [] });
        }
        const infoDecrypted = decryptXChaCha20Poly1305(payloadKey, infoData.payload);
        const infoText = utf8Decode(infoDecrypted);
        const infoJson = JSON.parse(infoText);
        const chapterUrl = `${host}/api/chapters_list/${id}`;
        let chapters = [];
        try {
            const chapterResp = await req(chapterUrl);
            const chapterData = JSON.parse(chapterResp.content);
            if (chapterData.payload) {
                const chapterDecrypted = decryptXChaCha20Poly1305(payloadKey, chapterData.payload);
                const chapterText = utf8Decode(chapterDecrypted);
                const chapterJson = JSON.parse(chapterText);
                if (Array.isArray(chapterJson)) {
                    chapters = chapterJson;
                } else if (chapterJson.data && Array.isArray(chapterJson.data)) {
                    chapters = chapterJson.data;
                } else if (chapterJson.chapters && Array.isArray(chapterJson.chapters)) {
                    chapters = chapterJson.chapters;
                } else if (chapterJson.list && Array.isArray(chapterJson.list)) {
                    chapters = chapterJson.list;
                }
            }
        } catch (e) {}
        const vod = {
            vod_id: id.toString(),
            vod_name: infoJson.title || '',
            vod_pic: infoJson.cover_url || '',
            vod_year: infoJson.year || '',
            vod_area: infoJson.cat || '',
            vod_actor: infoJson.teller || '',
            vod_director: infoJson.author || '',
            vod_content: infoJson.intro || infoJson.synopsis || '',
            vod_score: infoJson.scores?.toString() || '',
            type_name: infoJson.type || '',
            vod_play_from: '',
            vod_play_url: ''
        };
        if (chapters.length > 0) {
            const playFrom = ['听友FM'];
            const episodes = [];
            for (let i = 0; i < chapters.length; i++) {
                const chap = chapters[i];
                const chapIndex = chap.index || (i + 1);
                const chapName = chap.name || chap.title || `第${chapIndex}集`;
                const paramObj = { album_id: parseInt(id), chapter_idx: chapIndex };
                const paramBytes = utf8Encode(JSON.stringify(paramObj));
                const encryptedParam = await encryptRequestParam(payloadKey, paramBytes, payloadVersion);
                episodes.push(`${chapName}$${encryptedParam}`);
            }
            vod.vod_play_from = playFrom.join('$$$');
            vod.vod_play_url = episodes.join('#');
        }
        return JSON.stringify({ list: [vod] });
    } catch (e) {
        return JSON.stringify({ list: [] });
    }
}

async function play(flag, vid, flags) {
    try {
        if (!host || !payloadKey) {
            return JSON.stringify({ jx: 0, parse: 0, url: "", header: {} });
        }
        if (!vid || typeof vid !== 'string' || vid.length < 50) {
            return JSON.stringify({ jx: 0, parse: 0, url: "", header: {} });
        }
        const headers = {
            ...GLOBAL_HEADERS,
            'X-Payload-Version': String(payloadVersion)
        };
        const resp = await req(`${host}/api/play_token`, {
            method: 'POST',
            headers: headers,
            body: vid,
            _cipher: false
        });
        let respData;
        try {
            respData = JSON.parse(resp.content);
        } catch (e) {
            return JSON.stringify({ jx: 0, parse: 0, url: "", header: {} });
        }
        if (!respData.payload) {
            return JSON.stringify({ jx: 0, parse: 0, url: "", header: {} });
        }
        const decrypted = decryptXChaCha20Poly1305(payloadKey, respData.payload);
        const text = utf8Decode(decrypted);
        const playInfo = JSON.parse(text);
        const playUrl = playInfo.url || playInfo.play_url || playInfo.src || '';
        if (!playUrl) {
            return JSON.stringify({ jx: 0, parse: 0, url: "", header: {} });
        }
        return JSON.stringify({
            jx: 0,
            parse: 0,
            url: playUrl,
            header: { "User-Agent": GLOBAL_HEADERS['User-Agent'] }
        });
    } catch (e) {
        return JSON.stringify({ jx: 0, parse: 0, url: "", header: {} });
    }
}

export function __jsEvalReturn() {
    return {
        init: init,
        home: home,
        homeVod: homeVod,
        category: category,
        search: search,
        detail: detail,
        play: play
    };
}

export function nextPowerOfTwo(value) {
    let result = 1;
    while (result < value) result *= 2;
    return result;
}

// Shared outline for the wordmark and Mamo. Only the terminal changes when carrying a letter.
export const mamoRaisedTrunk = "V65C99 76 103 80 110 80C123 80 126 69 128 57C129 50.5 137 50.5 139 57C143 80 127 97 108 97C96 97 87 94 83.1 84.6";
export const mamoFoot = "M-7 3Q-6 -1 0 -1Q6 -1 7 3L8.3 17Q8.6 21.5 4 21.5H-4Q-8.6 21.5 -8.3 17Z";
export const mamoEar = "M20 7C9 1 -13 11 -26 32C-38 54 -32 72 -17 72C-9 72 -3 66 -3 59C-6 37 2 19 20 7Z";
const terminal = "V70C99 81.4 101.1 85.6 107.2 85.6C110.9 85.6 114.8 83.7 119.4 80.1C116.1 90.4 106.5 97.2 96.9 97.2C89.3 97.2 83.9 93 83.1 84.6";

export function amaraOutline(tip = terminal) {
  return `M50 0C78 0 99 20.9 99 49${tip}C75 94.2 62.9 100 48.4 100C21.1 100 0 78.4 0 50.6C0 22.1 21.7 0 50 0ZM48.1 11.7C28.7 11.7 15 28.1 15 48.4C15 70 29.2 88.3 50.9 88.3C70.3 88.3 84 71.9 84 51.6C84 30 69.8 11.7 48.1 11.7Z`;
}

export const amaraClosedEye = "M-14 -2.6C-14.5 -5.2 -12.6 -6 -11.1 -4.4Q0 5.4 11.1 -4.4C12.6 -6 14.5 -5.2 14 -2.6C10.3 9 -10.3 9 -14 -2.6Z";

// SSLCommerz V4 total_amount is inclusive, expressed here in hundredths of BDT.
export const minFeeMinor = 1000;
export const maxFeeMinor = 50000000;

export function validFee(amount) {
  return Number.isSafeInteger(amount) && amount >= minFeeMinor && amount <= maxFeeMinor;
}

export function feeRange(price) {
  return { $type: ["int", "long"], $gte: Math.max(minFeeMinor, price.$gte ?? minFeeMinor),
    $lte: Math.min(maxFeeMinor, price.$lte ?? maxFeeMinor) };
}

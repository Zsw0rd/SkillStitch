const checkoutScript = "https://checkout.razorpay.com/v1/checkout.js";

let pendingLoad: Promise<void> | undefined;

export function loadRazorpayCheckout() {
  if (window.Razorpay) return Promise.resolve();
  if (pendingLoad) return pendingLoad;

  pendingLoad = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = checkoutScript;
    script.async = true;

    function failed() {
      script.remove();
      pendingLoad = undefined;
      reject(new Error("Razorpay Checkout could not load. Check your connection and try again."));
    }

    script.addEventListener("load", () => {
      if (window.Razorpay) resolve();
      else failed();
    }, { once: true });
    script.addEventListener("error", failed, { once: true });
    document.head.appendChild(script);
  });

  return pendingLoad;
}

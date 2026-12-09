// The clinic pages: a browser that is not signed in goes to the sign-in page.
// This decides what the page shows; every clinic route on the server checks
// the cookie again, since route middleware runs only for page navigation.
export default defineNuxtRouteMiddleware(async () => {
  // useRequestFetch passes the browser's cookie along during server rendering.
  const { clinician } = await useRequestFetch()<{ clinician: boolean }>('/api/clinic/session');
  if (!clinician) return navigateTo('/clinic/sign-in');
});

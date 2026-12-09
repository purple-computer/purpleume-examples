// The signed-in interviewer, from GET /api/session. During server rendering
// useFetch passes the request's cookie on to the route.
export interface Interviewer {
  id: string;
  name: string;
}

export async function useInterviewer() {
  const { data, refresh } = await useFetch<{ interviewer: Interviewer | null }>('/api/session', { key: 'session' });
  return { interviewer: computed(() => data.value?.interviewer ?? null), refresh };
}

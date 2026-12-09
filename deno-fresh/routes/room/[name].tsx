// The room page: rendered on the server; only CallRoom runs in the browser.
import CallRoom from '../../islands/CallRoom.tsx';
import { define } from '../../utils.ts';

export const handler = define.handlers({
  GET(ctx) {
    // Signed out, or signed in to another room: back to the sign-in form.
    if (ctx.state.session?.room !== ctx.params.name) {
      return new Response(null, { status: 303, headers: { location: `/?${new URLSearchParams({ room: ctx.params.name })}` } });
    }
    return { data: { room: ctx.params.name, name: ctx.state.session.name } };
  },
});

export default define.page<typeof handler>(function Room({ data }) {
  return (
    <main>
      <h1>Room {data.room}</h1>
      {/* Props must be serialisable: the island fetches its own token. */}
      <CallRoom room={data.room} name={data.name} />
    </main>
  );
});

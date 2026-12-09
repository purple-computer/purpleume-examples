// The rules, then the chat. Everything else is in the resource routes.
import { useState } from 'react';

import { Chat } from '../chat';

export function meta() {
  return [{ title: 'Random video chat' }];
}

export default function Home() {
  const [agreed, setAgreed] = useState(false);
  return (
    <main>
      <h1>Random video chat</h1>
      {agreed ? (
        <Chat />
      ) : (
        // Replace these rules with your own terms of use and age check.
        <section className="rules">
          <p>You will be paired with a random person for a video call. Before you start:</p>
          <ul>
            <li>You must be 18 or older.</li>
            <li>No nudity, sexual content, violence or anything dangerous. Video is checked automatically and flagged video is hidden.</li>
            <li>Press Report if someone breaks the rules. People who are reported or flagged are removed.</li>
          </ul>
          <button onClick={() => setAgreed(true)}>I am 18 or older and agree</button>
        </section>
      )}
    </main>
  );
}

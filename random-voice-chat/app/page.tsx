'use client';

import { useState } from 'react';

import { Voice } from './voice';

export default function Home() {
  const [agreed, setAgreed] = useState(false);
  return (
    <main>
      <h1>Random voice chat</h1>
      {agreed ? (
        <Voice />
      ) : (
        // Replace these rules with your own terms of use and age check.
        <section className="rules">
          <p>You will be paired with a random stranger for a voice call. No camera, no names: each of you gets a random nickname.</p>
          <ul>
            <li>You must be 18 or older.</li>
            <li>Be kind. No harassment, threats or hate.</li>
            <li>Press Report if someone breaks the rules. People who are reported are removed and cannot be matched for a day.</li>
          </ul>
          <button id="agree" onClick={() => setAgreed(true)}>
            I am 18 or older and agree
          </button>
        </section>
      )}
    </main>
  );
}

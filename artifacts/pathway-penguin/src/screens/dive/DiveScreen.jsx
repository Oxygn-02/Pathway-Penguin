import { useEffect, useRef } from "react";
import "@fontsource/nunito/latin-600.css";
import "@fontsource/nunito/latin-700.css";
import "@fontsource/nunito/latin-800.css";
import "@fontsource/nunito/latin-900.css";
import "lenis/dist/lenis.css";
import "./dive.css";
import { createDive } from "./engine.js";

const CLOSE_ICON = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
);

/**
 * Dive, the game mode: seven timed questions, one per dive. The look and motion come from the
 * standalone prototype. This component owns the markup; engine.js runs the game on it with GSAP
 * and Lenis, and every mark, tier and depth comes back from the server (/api/dive/*).
 */
export function DiveScreen({ user, onExit }) {
  const rootRef = useRef(null);

  useEffect(() => {
    const dive = createDive({ root: rootRef.current, user, onExit });
    return () => dive.destroy();
    // The game is created once per visit; the user object only supplies a name.
  }, []);

  return (
    <div className="dive" ref={rootRef} role="region" aria-label="Pathway Penguin Dive">
      <div id="world" aria-hidden="true" />
      <img id="pip" src="/pip.png" alt="Pip the penguin" width="200" height="300" />

      <button type="button" className="brandpill" id="brand" aria-label="Back to Pathway Penguin">
        <img src="/pip.png" alt="" width="200" height="300" />Pathway Penguin
      </button>

      <main>
        <section className="panel card start" id="p-start" aria-labelledby="t-start">
          <h1 id="t-start">Ready to dive?</h1>
          <p className="small who" id="who" />
          <div className="opts" id="subjects" />
          <p className="small" id="startMsg" role="status" />
          <button type="button" className="btn big" id="go" style={{ width: "100%" }}>Start dive</button>
          <button type="button" className="btn sec" id="openBoard" style={{ width: "100%", marginTop: 10 }}>Leaderboard</button>
        </section>

        <section className="panel card" id="p-board" hidden aria-labelledby="t-board">
          <div className="bhead"><h2 id="t-board">This week</h2>
            <button type="button" className="iconbtn" id="closeBoard" aria-label="Close leaderboard">{CLOSE_ICON}</button></div>
          <div data-board="start" />
        </section>

        <div className="hud" id="hud" hidden>
          <div className="hleft">
            <button type="button" className="iconbtn" id="quit" aria-label="Leave dive">{CLOSE_ICON}</button>
            <div className="hcard"><div className="lab">Depth</div><b id="hDepth" className="num">0 m</b></div>
          </div>
          <div className="hmid"><div className="pips" id="pips" aria-hidden="true" /><span className="cnt" id="hCount" /></div>
          <div className="hcard right"><div className="lab">Marks</div><b id="hMarks" className="num">0</b></div>
        </div>
        <div className="you" id="you" hidden aria-hidden="true"><span>You</span></div>

        <section className="panel card" id="p-q" hidden aria-live="polite">
          <h2 className="qtext" id="qText" />
          <p className="small qmarks" id="qMarks" />
        </section>

        <form className="bar" id="bar" autoComplete="off" hidden>
          <div className="barrow">
            <div className="timer" id="timer" role="timer" aria-label="Seconds left">
              <svg viewBox="0 0 56 56" aria-hidden="true"><circle className="bg" cx="28" cy="28" r="24" /><circle className="fg" id="ring" cx="28" cy="28" r="24" pathLength="100" strokeDasharray="100" strokeDashoffset="0" /></svg>
              <span id="tnum" className="num">20</span>
            </div>
            <label className="sr" htmlFor="dive-ans">Your answer</label>
            <input id="dive-ans" type="text" placeholder="Type your answer" enterKeyHint="go" maxLength={300} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <button className="btn big" type="submit">Dive</button>
          </div>
        </form>

        <section className="panel card reveal" id="p-rev" hidden aria-live="polite">
          <div className="tico" id="rIco" />
          <h2 className="tname" id="rName" />
          <p className="quote" id="rQuote" />
          <p className="gainline num" id="rGain" />
          <ul className="ms" id="ms" />
          <button type="button" className="btn sec challenge" id="challenge" hidden>Challenge this mark</button>
        </section>
        <button type="button" className="btn big next" id="next" hidden />

        <section className="res" id="res" hidden aria-labelledby="rLine">
          <div className="res-inner" id="resInner">
            <div className="sky">
              <h2 id="rLine" />
              <p className="small" id="rSubj" />
              <div className="row"><button type="button" className="btn big" id="again">Dive again</button><button type="button" className="btn sec big" id="share">Share</button><button type="button" className="btn sec big" id="finish">Done</button></div>
            </div>
            <div className="card dive-card">
              <svg className="prof" id="prof" role="img" aria-label="Your dive profile" />
              <p className="statline" id="statline" />
            </div>
            <div className="card board"><div className="bhead"><h3>This week</h3></div><div data-board="res" /></div>
            <div className="card log">
              <h3>Question by question</h3>
              <ol id="logList" />
            </div>
          </div>
        </section>
      </main>

      <div className="toast" id="toast" aria-live="polite" />
    </div>
  );
}

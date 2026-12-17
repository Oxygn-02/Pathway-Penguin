/**
 * Starter question bank for Dive. These questions were written for Pathway Penguin in the style of
 * GCSE recall questions. They are NOT copied from exam-board papers, so they carry no licence. Add
 * real papers through the database, and check where each question came from before it goes in.
 *
 * `re` holds the accepted patterns for one mark-scheme point. Answers are lower-cased and have
 * spacing tidied first (maths answers have all spaces removed), then each pattern is tested.
 */
export interface SeedPoint { l: string; re: string[]; m?: number }
export interface SeedQuestion { q: string; marks: number; long?: boolean; ns?: boolean; pts: SeedPoint[] }
export interface SeedPaper { slug: string; subject: string; name: string; board: string; questions: SeedQuestion[] }

export const SEED_PAPERS: SeedPaper[] = [
  {
    slug: "aqa-combined-science-p1",
    subject: "Combined Science",
    name: "Paper 1",
    board: "AQA",
    questions: [
      { q: "Name the part of the cell where aerobic respiration takes place.", marks: 1,
        pts: [{ l: "Mitochondria", re: ["mitochondri"] }] },
      { q: "Give one factor that affects the rate of a chemical reaction.", marks: 1, pts: [
        { l: "Temperature", re: ["temp", "heat", "hotter", "warm"] },
        { l: "Concentration", re: ["concentrat"] },
        { l: "Surface area", re: ["surface", "powder", "smaller pieces", "crush"] },
        { l: "Catalyst", re: ["catalys"] },
        { l: "Pressure (of a gas)", re: ["pressure"] }] },
      { q: "State the unit of electrical resistance.", marks: 1,
        pts: [{ l: "Ohm (Ω)", re: ["\\bohms?\\b", "ω"] }] },
      { q: "Explain why increasing the temperature increases the rate of a reaction.", marks: 2, long: true, pts: [
        { l: "Particles have more energy / move faster", re: ["more energy", "faster", "kinetic", "move more", "moving more", "vibrat", "speed"] },
        { l: "Collisions are more frequent", re: ["collisions", "collide", "more often", "frequen"] },
        { l: "More collisions have energy ≥ activation energy", re: ["activation", "successful", "enough energy"] }] },
      { q: "Name one noble gas.", marks: 1, pts: [
        { l: "Helium", re: ["helium", "^he$"] }, { l: "Neon", re: ["neon", "^ne$"] },
        { l: "Argon", re: ["argon", "^ar$"] }, { l: "Krypton", re: ["krypton", "^kr$"] },
        { l: "Xenon", re: ["xenon", "^xe$"] }, { l: "Radon", re: ["radon", "^rn$"] }] },
      { q: "Give two ways the body stops pathogens getting in.", marks: 2, long: true, pts: [
        { l: "Skin", re: ["skin"] },
        { l: "Stomach acid", re: ["stomach", "acid"] },
        { l: "Nose hairs / mucus", re: ["mucus", "nose", "hair"] },
        { l: "Cilia in the trachea and bronchi", re: ["cilia", "trachea", "bronch"] }] },
      { q: "Name the gas produced when a metal reacts with an acid.", marks: 1,
        pts: [{ l: "Hydrogen", re: ["hydrogen", "^h2$", "^h₂$"] }] },
      { q: "Name the process plants use to make glucose.", marks: 1,
        pts: [{ l: "Photosynthesis", re: ["photosynth"] }] },
      { q: "Name the force that pulls objects towards the Earth.", marks: 1,
        pts: [{ l: "Gravity / weight", re: ["gravit", "weight"] }] },
      { q: "What is the chemical symbol for sodium?", marks: 1,
        pts: [{ l: "Na", re: ["\\bna\\b"] }] },
    ],
  },
  {
    slug: "aqa-maths-p1-higher",
    subject: "Maths",
    name: "Paper 1 Higher",
    board: "AQA",
    questions: [
      { q: "Write 0.375 as a fraction in its simplest form.", marks: 1, ns: true,
        pts: [{ l: "3/8", re: ["^3/8$", "threeeighths", "^\\D*3/8$"] }] },
      { q: "Solve 3x + 7 = 22", marks: 1, ns: true,
        pts: [{ l: "x = 5", re: ["^[a-z=:]*5$"] }] },
      { q: "Work out 15% of 240.", marks: 1, ns: true,
        pts: [{ l: "36", re: ["^[a-z=:]*36$"] }] },
      { q: "Write down a prime number between 20 and 30.", marks: 1, ns: true,
        pts: [{ l: "23", re: ["^[a-z=:]*23$"] }, { l: "29", re: ["^[a-z=:]*29$"] }] },
      { q: "Expand and simplify (x + 3)(x + 2)", marks: 2, long: true, ns: true, pts: [
        { l: "x² + 5x + 6", re: ["^x\\^?2\\+5x\\+6$", "^x\\*\\*2\\+5x\\+6$"], m: 2 },
        { l: "x² + 3x + 2x + 6 (not simplified)", re: ["^x\\^?2\\+(3x\\+2x|2x\\+3x)\\+6$"], m: 1 }] },
      { q: "Find the next term: 2, 5, 10, 17, …", marks: 1, ns: true,
        pts: [{ l: "26", re: ["^[a-z=:]*26$"] }] },
      { q: "Name a quadrilateral with exactly one pair of parallel sides.", marks: 1,
        pts: [{ l: "Trapezium", re: ["trapezi", "trapezoid"] }] },
      { q: "Write 4/5 as a percentage.", marks: 1, ns: true,
        pts: [{ l: "80%", re: ["^[a-z=:]*80(%|percent|per cent)?$"] }] },
      { q: "Work out the median of 3, 9, 4, 7, 12.", marks: 1, ns: true,
        pts: [{ l: "7", re: ["^[a-z=:]*7$"] }] },
      { q: "Work out 7² − 5.", marks: 1, ns: true,
        pts: [{ l: "44", re: ["^[a-z=:]*44$"] }] },
    ],
  },
];

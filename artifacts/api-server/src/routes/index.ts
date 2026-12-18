import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import aiRouter from "./ai.js";
import markingRouter from "./marking.js";
import authRouter from "./auth.js";
import googleAuthRouter from "./googleAuth.js";
import pathwaysRouter from "./pathways.js";
import calendarRouter from "./calendar.js";
import quizResultsRouter from "./quizResults.js";
import leaderboardRouter from "./leaderboard.js";
import adminRouter from "./admin.js";
import examsRouter from "./exams.js";
import sourcesRouter from "./sources.js";
import sourceQuizzesRouter from "./sourceQuizzes.js";
import accountRouter from "./account.js";
import diveRouter from "./dive.js";
import questionSourcesRouter from "./questionSources.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(aiRouter);
router.use(markingRouter);
router.use(authRouter);
router.use(googleAuthRouter);
router.use(pathwaysRouter);
router.use(calendarRouter);
router.use(quizResultsRouter);
router.use(leaderboardRouter);
router.use(adminRouter);
router.use(examsRouter);
router.use(sourcesRouter);
router.use(sourceQuizzesRouter);
router.use(accountRouter);
router.use(diveRouter);
router.use(questionSourcesRouter);

export default router;

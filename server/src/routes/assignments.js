/*
 * Assignment routes: FR 11-15, plus priority override FR 23.
 */
import { Router } from "express";
import Assignment from "../models/Assignment.js";
import { parseDueDate } from "../models/Task.js";
import Course from "../models/Course.js";
import PriorityEngine from "../services/PriorityEngine.js";
import { requireAuth, handle } from "../middleware/auth.js";

const router = Router();
router.use(requireAuth);

/* GET /api/assignments?courseId=&status= */
router.get(
  "/",
  handle(async (req, res) => {
    const query = { userId: req.user.userId };
    if (req.query.courseId) query.courseId = Number(req.query.courseId);
    if (req.query.status) query.status = req.query.status;

    const assignments = await Assignment.find(query).sort({ dueDate: 1 });
    res.json({ assignments });
  })
);

/* FR 11: POST /api/assignments  (must be filed under a course the student owns) */
router.post(
  "/",
  handle(async (req, res) => {
    const { courseId, title, dueDate, estimatedHours, gradeWeight } = req.body;

    const course = await Course.findOne({
      courseId: Number(courseId),
      userId: req.user.userId,
    });
    if (!course) {
      return res.status(400).json({ error: "That course does not exist on your account" });
    }

    if (
      typeof title !== "string" ||
      !title.trim() ||
      typeof dueDate !== "string" ||
      !dueDate
    ) {
      return res.status(400).json({ error: "Title and due date are required" });
    }

  // Prevent duplicate assignments with the same title, course and due date.
    const normalizedTitle = title.trim().toLowerCase();

    // Accept YYYY-MM-DD and ISO timestamps ending in Z.
    const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(dueDate);
    const isTimestamp =
     /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(dueDate);

    const datePart = dueDate.slice(0, 10);
    const [year, month, day] = datePart.split("-").map(Number);

    const calendarDate = new Date(Date.UTC(year, month - 1, day));

    const validCalendarDate =
      calendarDate.getUTCFullYear() === year &&
      calendarDate.getUTCMonth() === month - 1 &&
      calendarDate.getUTCDate() === day;

    const validTimestamp =
      !isTimestamp || !Number.isNaN(Date.parse(dueDate));

    if (
      (!isDateOnly && !isTimestamp) ||
      !validCalendarDate ||
      !validTimestamp
    ) {
      return res.status(400).json({ error: "Invalid due date" });
    }

    // Use the calendar day the due date is stored on (see parseDueDate in Task.js).
    const stored = new Date(parseDueDate(dueDate));
    const startDay = new Date(stored.getFullYear(), stored.getMonth(), stored.getDate());
    const endDay = new Date(stored.getFullYear(), stored.getMonth(), stored.getDate(), 23, 59, 59, 999);


    const existingAssignments = await Assignment.find({
      userId: req.user.userId,
      courseId: course.courseId,
      dueDate: { $gte: startDay, $lte: endDay },
    });

    const duplicate = existingAssignments.some(
      (a) => a.title.trim().toLowerCase() === normalizedTitle
    );

    if (duplicate) {
      return res.status(409).json({
        error: "An assignment with that title and due date already exists for this course.",
        code: "DUPLICATE_ASSIGNMENT",
      });
    }

    const assignment = await Assignment.create({
      userId: req.user.userId,
      courseId: course.courseId,
      title: title.trim(),
      dueDate,
      estimatedHours: estimatedHours ?? 0,
      gradeWeight: gradeWeight ?? 0,
    });
    assignment.priorityScore = PriorityEngine.computeScore(assignment);
    await assignment.save();

    res.status(201).json({ assignment });
  })
);

/* FR 13: PATCH /api/assignments/:taskId/effort */
router.patch(
  "/:taskId/effort",
  handle(async (req, res) => {
    const a = await Assignment.findOne({
      taskId: Number(req.params.taskId),
      userId: req.user.userId,
    });
    if (!a) return res.status(404).json({ error: "Assignment not found" });
    await a.setEffort(req.body.estimatedHours);
    res.json({ assignment: a });
  })
);

/* FR 14: PATCH /api/assignments/:taskId/weight */
router.patch(
  "/:taskId/weight",
  handle(async (req, res) => {
    const a = await Assignment.findOne({
      taskId: Number(req.params.taskId),
      userId: req.user.userId,
    });
    if (!a) return res.status(404).json({ error: "Assignment not found" });
    await a.setWeight(req.body.gradeWeight);
    res.json({ assignment: a });
  })
);

/* FR 15: PATCH /api/assignments/:taskId/status  (Task.updateStatus, inherited) */
router.patch(
  "/:taskId/status",
  handle(async (req, res) => {
    const a = await Assignment.findOne({
      taskId: Number(req.params.taskId),
      userId: req.user.userId,
    });
    if (!a) return res.status(404).json({ error: "Assignment not found" });
    await a.updateStatus(req.body.status);
    res.json({ assignment: a });
  })
);

/* DELETE /api/assignments/:taskId */
router.delete(
  "/:taskId",
  handle(async (req, res) => {
    const a = await Assignment.findOneAndDelete({
      taskId: Number(req.params.taskId),
      userId: req.user.userId,
    });
    if (!a) return res.status(404).json({ error: "Assignment not found" });
    res.json({ message: `Deleted "${a.title}"` });
  })
);

export default router;

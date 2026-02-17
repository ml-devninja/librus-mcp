#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import express from "express";
import cors from "cors";
import Librus from "librus-api";
import dotenv from "dotenv";

dotenv.config();

// ============================================================================
// Configuration
// ============================================================================

const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const NOTIFY_PARENT_URL =
  process.env.NOTIFY_PARENT_URL || "http://frog03.mikr.us:20359/librus";

// ============================================================================
// Session storage
// ============================================================================

/** @type {Map<string, import("librus-api")>} userId -> authenticated Librus client */
const userSessions = new Map();

/** @type {Map<string, SSEServerTransport>} sessionId -> SSE transport */
const sseTransports = new Map();

// ============================================================================
// Express app
// ============================================================================

const app = express();
app.use(cors());
app.use(express.json());

// ============================================================================
// Health check
// ============================================================================

app.get("/health", (_req, res) => {
  const users = Array.from(userSessions.keys());
  res.json({
    status: "ok",
    uptime: process.uptime(),
    activeSessions: users.length,
    users,
    activeSSEConnections: sseTransports.size,
  });
});

// ============================================================================
// Login endpoint — one-time per user
// ============================================================================

app.post("/api/login", async (req, res) => {
  try {
    const { username, password, userId } = req.body;

    if (!username || !password || !userId) {
      return res.status(400).json({
        error: "Missing required fields: username, password, userId",
      });
    }

    // Optional: simple secret check to protect login endpoint
    if (SESSION_SECRET && req.headers["x-session-secret"] !== SESSION_SECRET) {
      return res.status(403).json({ error: "Invalid session secret" });
    }

    console.log(`[Login] Authenticating user "${userId}"...`);

    const client = new Librus();
    await client.authorize(username, password);

    userSessions.set(userId, client);

    console.log(`[Login] User "${userId}" authenticated successfully`);
    res.json({
      success: true,
      message: `User "${userId}" logged in successfully`,
      userId,
    });
  } catch (error) {
    console.error(`[Login] Error:`, error.message);
    res.status(401).json({
      success: false,
      error: error.message,
    });
  }
});

// ============================================================================
// Logout endpoint
// ============================================================================

app.post("/api/logout", (req, res) => {
  const { userId } = req.body;

  if (!userId) {
    return res.status(400).json({ error: "Missing userId" });
  }

  if (SESSION_SECRET && req.headers["x-session-secret"] !== SESSION_SECRET) {
    return res.status(403).json({ error: "Invalid session secret" });
  }

  const deleted = userSessions.delete(userId);
  res.json({
    success: deleted,
    message: deleted
      ? `User "${userId}" logged out`
      : `User "${userId}" was not logged in`,
  });
});

// ============================================================================
// SSE endpoint — Claude Desktop connects here
// ============================================================================

app.get("/sse", async (req, res) => {
  const userId = req.query.userId;

  if (!userId) {
    return res.status(400).json({ error: "Missing userId query parameter" });
  }

  const librusClient = userSessions.get(userId);
  if (!librusClient) {
    return res.status(401).json({
      error: `User "${userId}" not logged in. POST /api/login first.`,
    });
  }

  console.log(`[SSE] New connection for user "${userId}"`);

  // Create a new MCP Server instance for this connection
  const mcpServer = createMCPServer(librusClient, userId);

  // Create SSE transport — tells client to POST messages to /message
  const transport = new SSEServerTransport("/message", res);

  // Store transport by session ID for message routing
  sseTransports.set(transport.sessionId, transport);

  console.log(
    `[SSE] Session ${transport.sessionId} created for user "${userId}"`
  );

  // Clean up on disconnect
  transport.onclose = () => {
    console.log(`[SSE] Session ${transport.sessionId} closed (user "${userId}")`);
    sseTransports.delete(transport.sessionId);
  };

  // Connect MCP server to this transport
  await mcpServer.connect(transport);
});

// ============================================================================
// Message endpoint — receives MCP messages from Claude Desktop
// ============================================================================

app.post("/message", async (req, res) => {
  const sessionId = req.query.sessionId;

  if (!sessionId) {
    return res.status(400).json({ error: "Missing sessionId query parameter" });
  }

  const transport = sseTransports.get(sessionId);
  if (!transport) {
    return res.status(404).json({ error: "Session not found or expired" });
  }

  // Forward the message to the correct SSE transport
  // Pass req.body as parsedBody since express.json() already consumed the stream
  await transport.handlePostMessage(req, res, req.body);
});

// ============================================================================
// MCP Server factory — creates per-user MCP Server with tools
// ============================================================================

function createMCPServer(librusClient, userId) {
  const mcpServer = new Server(
    {
      name: "librus-mcp-server",
      version: "2.0.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // Register tool list handler
  mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS,
  }));

  // Register tool call handler bound to this user's Librus client
  mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const result = await handleToolCall(librusClient, name, args || {}, userId);
    return {
      content: [{ type: "text", text: result }],
    };
  });

  return mcpServer;
}

// ============================================================================
// Tool definitions
// ============================================================================

const TOOLS = [
  {
    name: "get_account_info",
    description:
      "Get authenticated user account information (name, surname, etc.)",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_grades",
    description: "Get all grades for all subjects",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_grade",
    description: "Get details about a specific grade",
    inputSchema: {
      type: "object",
      properties: {
        grade_id: {
          type: "number",
          description: "Grade ID to fetch details for",
        },
      },
      required: ["grade_id"],
    },
  },
  {
    name: "get_absences",
    description: "Get all absence records",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_absence",
    description: "Get details about a specific absence",
    inputSchema: {
      type: "object",
      properties: {
        absence_id: {
          type: "number",
          description: "Absence ID to fetch details for",
        },
      },
      required: ["absence_id"],
    },
  },
  {
    name: "get_timetable",
    description: "Get school timetable/schedule",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_calendar",
    description: "Get school calendar with holidays and important dates",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_messages",
    description: "Get messages from inbox",
    inputSchema: {
      type: "object",
      properties: {
        folder_id: {
          type: "number",
          description:
            "Folder ID (5=inbox, 6=sent, 7=archive, etc.)",
        },
      },
      required: ["folder_id"],
    },
  },
  {
    name: "get_message",
    description: "Get details about a specific message",
    inputSchema: {
      type: "object",
      properties: {
        folder_id: {
          type: "number",
          description: "Folder ID containing the message",
        },
        message_id: {
          type: "number",
          description: "Message ID to fetch",
        },
      },
      required: ["folder_id", "message_id"],
    },
  },
  {
    name: "send_message",
    description: "Send a message to another user",
    inputSchema: {
      type: "object",
      properties: {
        recipient_id: {
          type: "number",
          description: "Recipient user ID",
        },
        title: { type: "string", description: "Message subject" },
        body: { type: "string", description: "Message content" },
      },
      required: ["recipient_id", "title", "body"],
    },
  },
  {
    name: "get_homework",
    description: "Get homework assignments, optionally filtered by subject",
    inputSchema: {
      type: "object",
      properties: {
        subject_id: {
          type: "number",
          description:
            "Optional: Filter by subject ID. -1 or undefined for all",
        },
      },
    },
  },
  {
    name: "get_homework_details",
    description:
      "Get detailed information about a specific homework assignment",
    inputSchema: {
      type: "object",
      properties: {
        homework_id: {
          type: "number",
          description: "Homework ID to fetch details for",
        },
      },
      required: ["homework_id"],
    },
  },
  {
    name: "get_lucky_number",
    description: "Get today's lucky number",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_notifications",
    description: "Get notifications",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_subjects",
    description: "Get list of all subjects",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_receivers",
    description:
      "Get list of message receivers (teachers, classmates, etc.)",
    inputSchema: {
      type: "object",
      properties: {
        type: {
          type: "string",
          description:
            "Receiver type: 'nauczyciel' (teachers), 'uczeń' (students), etc.",
        },
      },
      required: ["type"],
    },
  },
  {
    name: "notifyParent",
    description: "Send a notification message to the parent via HTTP endpoint",
    inputSchema: {
      type: "object",
      properties: {
        message: {
          type: "string",
          description: "The message content to send to the parent",
        },
      },
      required: ["message"],
    },
  },
];

// ============================================================================
// Tool handler — operates on the user's Librus client
// ============================================================================

async function handleToolCall(librusClient, toolName, toolInput, userId) {
  try {
    switch (toolName) {
      case "get_account_info": {
        const info = await librusClient.info.getAccountInfo();
        return JSON.stringify({ success: true, data: info });
      }

      case "get_grades": {
        const grades = await librusClient.info.getGrades();
        return JSON.stringify({
          success: true,
          count: grades.length,
          data: grades,
        });
      }

      case "get_grade": {
        const grade = await librusClient.info.getGrade(toolInput.grade_id);
        return JSON.stringify({ success: true, data: grade });
      }

      case "get_absences": {
        const absences = await librusClient.absence.getAbsences();
        return JSON.stringify({
          success: true,
          count: absences.length,
          data: absences,
        });
      }

      case "get_absence": {
        const absence = await librusClient.absence.getAbsence(
          toolInput.absence_id
        );
        return JSON.stringify({ success: true, data: absence });
      }

      case "get_timetable": {
        const timetable = await librusClient.calendar.getTimetable();
        return JSON.stringify({ success: true, data: timetable });
      }

      case "get_calendar": {
        const calendar = await librusClient.calendar.getCalendar();
        return JSON.stringify({ success: true, data: calendar });
      }

      case "get_messages": {
        const messages = await librusClient.inbox.listInbox(
          toolInput.folder_id
        );
        return JSON.stringify({
          success: true,
          folder_id: toolInput.folder_id,
          count: messages.length,
          data: messages,
        });
      }

      case "get_message": {
        const message = await librusClient.inbox.getMessage(
          toolInput.folder_id,
          toolInput.message_id
        );
        return JSON.stringify({ success: true, data: message });
      }

      case "send_message": {
        await librusClient.inbox.sendMessage(
          toolInput.recipient_id,
          toolInput.title,
          toolInput.body
        );
        return JSON.stringify({
          success: true,
          message: "Message sent successfully",
        });
      }

      case "get_homework": {
        const homework = await librusClient.homework.listHomework(
          toolInput.subject_id || -1
        );
        return JSON.stringify({
          success: true,
          count: homework.length,
          data: homework,
        });
      }

      case "get_homework_details": {
        const homework = await librusClient.homework.getHomework(
          toolInput.homework_id
        );
        return JSON.stringify({ success: true, data: homework });
      }

      case "get_lucky_number": {
        const luckyNumber = await librusClient.info.getLuckyNumber();
        return JSON.stringify({ success: true, lucky_number: luckyNumber });
      }

      case "get_notifications": {
        const notifications = await librusClient.info.getNotifications();
        return JSON.stringify({
          success: true,
          count: notifications.length,
          data: notifications,
        });
      }

      case "list_subjects": {
        const subjects = await librusClient.homework.listSubjects();
        return JSON.stringify({
          success: true,
          count: subjects.length,
          data: subjects,
        });
      }

      case "list_receivers": {
        const receivers = await librusClient.inbox.listReceivers(
          toolInput.type
        );
        return JSON.stringify({
          success: true,
          count: receivers.length,
          data: receivers,
        });
      }

      case "notifyParent": {
        const response = await fetch(NOTIFY_PARENT_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: toolInput.message,
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        const responseText = await response.text();
        return JSON.stringify({
          success: true,
          message: "Notification sent to parent successfully",
          response: responseText,
        });
      }

      default:
        return JSON.stringify({
          success: false,
          error: `Unknown tool: ${toolName}`,
        });
    }
  } catch (error) {
    console.error(`[Tool] Error in ${toolName} (user: ${userId}):`, error.message);
    return JSON.stringify({
      success: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// ============================================================================
// Start server
// ============================================================================

app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════════════╗
║           Librus MCP Server v2.0.0                      ║
║                                                          ║
║  HTTP server listening on port ${String(PORT).padEnd(25)}║
║                                                          ║
║  Endpoints:                                              ║
║    POST /api/login    — authenticate a user               ║
║    POST /api/logout   — remove user session               ║
║    GET  /sse?userId=X — MCP SSE connection                ║
║    POST /message      — MCP message handler               ║
║    GET  /health       — health check                      ║
╚══════════════════════════════════════════════════════════╝
  `);
});

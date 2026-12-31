import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import { google } from "googleapis";

dotenv.config();

const app = express();

app.use(cors());
app.use(express.json());

const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY
});

// Google OAuth configuration
const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
);

let gmailTokens = null;
let emailHistory = [];

// Test backend
app.get("/", (req, res) => {
    res.send("ExportFlow Backend is running!");
});

// AI buyer classification
app.post("/api/classify", async (req, res) => {
    try {
        const { buyers } = req.body;

        if (!Array.isArray(buyers) || buyers.length === 0) {
            return res.status(400).json({
                error: "No buyers provided"
            });
        }

        const response = await ai.models.generateContent({
            model: "gemini-3.5-flash-lite",
            contents: `
                Classify the following buyers.

                Return a JSON array with:
                id, type, reason.

                Type must be Business or Individual.
                Use the available company and buyer information.
                Do not guess when information is insufficient.

                Buyers:
                ${JSON.stringify(buyers)}
            `,
            config: {
                responseMimeType: "application/json"
            }
        });

        const results = JSON.parse(response.text);

        res.json({ results });

    } catch (error) {
        console.error("Gemini error:", error);

        res.status(500).json({
            error: "AI classification failed"
        });
    }
});

// Start Google Gmail authentication
app.get("/auth/google", (req, res) => {
    const authUrl = oauth2Client.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: [
            "https://www.googleapis.com/auth/gmail.send"
        ]
    });

    res.redirect(authUrl);
});

// Google OAuth callback
app.get("/auth/google/callback", async (req, res) => {
    try {
        const { code } = req.query;

        if (!code) {
            return res.status(400).send("Google authorization code missing.");
        }

        const { tokens } = await oauth2Client.getToken(code);

        gmailTokens = {
            ...gmailTokens,
            ...tokens
        };

        oauth2Client.setCredentials(gmailTokens);

        console.log("Gmail connected successfully!");

        res.redirect(
            "http://127.0.0.1:5500/frontend/email-marketing.html?connected=true"
        );

    } catch (error) {
        console.error("Google OAuth error:", error);

        res.status(500).send(
            "Gmail connection failed. Check your OAuth configuration."
        );
    }
});

// Check Gmail connection
app.get("/api/gmail/status", (req, res) => {
    res.json({
        connected: Boolean(gmailTokens?.access_token)
    });
});

// Start server
// Send email through connected Gmail
app.post("/api/gmail/send", async (req, res) => {
    try {
        const { to, subject, message } = req.body;

        // Check Gmail connection
        const tokens = gmailTokens;

        if (!tokens) {
            return res.status(401).json({
                error: "Please connect Gmail first."
            });
        }

        // Validate email details
        if (!to || !subject || !message) {
            return res.status(400).json({
                error: "Recipient, subject and message are required."
            });
        }

        const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

        if (!emailPattern.test(to)) {
            return res.status(400).json({
                error: "Invalid recipient email."
            });
        }

        oauth2Client.setCredentials(tokens);

        const gmail = google.gmail({
            version: "v1",
            auth: oauth2Client
        });

        // Create email
        const email = [
            `To: ${to}`,
            `Subject: ${subject}`,
            "MIME-Version: 1.0",
            "Content-Type: text/plain; charset=UTF-8",
            "Content-Transfer-Encoding: 7bit",
            "",
            message
        ].join("\r\n");

        const encodedEmail = Buffer
            .from(email)
            .toString("base64url");

        // Send email
        const result = await gmail.users.messages.send({
            userId: "me",
            requestBody: {
                raw: encodedEmail
            }
        });

        // Save email history in session
        if (!req.session.emailHistory) {
            req.session.emailHistory = [];
        }

        emailHistory.unshift({
            to,
            subject,
            status: "Sent",
            date: new Date().toISOString(),
            messageId: result.data.id
        });

        res.json({
            success: true,
            message: "Email sent successfully!",
            messageId: result.data.id
        });

    } catch (error) {
        console.error("Gmail sending error:", error);

        res.status(500).json({
            success: false,
            error: error.message || "Email sending failed."
        });
    }
});

// Get email history
app.get("/api/gmail/history", (req, res) => {
    res.json({
        history: req.session.emailHistory || []
    });
});
app.listen(process.env.PORT || 5000, () => {
    console.log("ExportFlow backend running on port 5000");
});
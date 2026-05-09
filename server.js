require("dotenv").config();

const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const axios = require("axios");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cors = require("cors");

const app = express();

app.use(cors());

const server = http.createServer(app);

const wss = new WebSocket.Server({
    server
});

const PORT = process.env.PORT || 3000;

const downloads = new Map();

if (!fs.existsSync("./temp")) {
    fs.mkdirSync("./temp");
}

function generateId() {

    return crypto
        .randomBytes(16)
        .toString("hex");
}

async function sleep(ms) {

    return new Promise(resolve => {
        setTimeout(resolve, ms);
    });
}

async function generateMusic(
    paroles,
    titre,
    style,
    genre
) {

    const instrumental =
        paroles.trim() === "" ? 1 : 0;

    // =========================
    // CREATION TACHE MUSICFUL
    // =========================

    const response = await axios.post(
        "https://api.musicful.ai/v1/music/generate",
        {
            action: "auto",
            title: titre,
            style: style,
            lyrics: paroles,
            instrumental: instrumental,
            gender: genre,
            mv: "MFV2.0"
        },
        {
            headers: {
                "x-api-key":
                    process.env.MUSICFUL_API_KEY,
                "Content-Type":
                    "application/json"
            }
        }
    );

    console.log(
        "Réponse génération :",
        response.data
    );

    const taskId =
        response.data.id ||
        response.data.taskId ||
        response.data.task_id;

    if (!taskId) {

        throw new Error(
            "Impossible de récupérer le taskId"
        );
    }

    // =========================
    // ATTENTE RESULTAT
    // =========================

    for (let i = 0; i < 120; i++) {

        await sleep(5000);

        const statusResponse =
            await axios.get(
                "https://api.musicful.ai/v1/music/tasks",
                {
                    headers: {
                        "x-api-key":
                            process.env.MUSICFUL_API_KEY
                    },
                    params: {
                        ids: taskId
                    }
                }
            );

        console.log(
            "Etat tâche :",
            statusResponse.data
        );

        const task =
            statusResponse.data[0];

        if (!task) {
            continue;
        }

        // =========================
        // TERMINE
        // =========================

        if (
            task.status === 2 &&
            task.audio_url
        ) {

            return task.audio_url;
        }

        // =========================
        // ERREUR
        // =========================

        if (task.status === 3) {

            throw new Error(
                task.fail_reason ||
                "Generation échouée"
            );
        }
    }

    throw new Error(
        "Timeout génération"
    );
}

async function downloadFile(
    url,
    outputPath
) {

    const response = await axios({
        method: "GET",
        url: url,
        responseType: "stream"
    });

    const writer =
        fs.createWriteStream(outputPath);

    response.data.pipe(writer);

    return new Promise((resolve, reject) => {

        writer.on("finish", resolve);

        writer.on("error", reject);

    });
}

wss.on("connection", (ws) => {

    console.log(
        "Client connecté"
    );

    ws.on("message", async (message) => {

        try {

            const msg =
                message.toString();

            // =========================
            // FORMAT :
            // CM|paroles/titre/style/genre
            // =========================

            if (!msg.startsWith("CM|")) {

                ws.send(
                    "commande invalide"
                );

                return;
            }

            ws.send("patientez");

            const data =
                msg.substring(3);

            const parts =
                data.split("/");

            const paroles =
                parts[0] || "";

            const titre =
                parts[1] || "Sans titre";

            const style =
                parts[2] || "pop";

            const genre =
                parts[3] || "female";

            console.log({
                paroles,
                titre,
                style,
                genre
            });

            // =========================
            // GENERATION MUSIQUE
            // =========================

            const audioUrl =
                await generateMusic(
                    paroles,
                    titre,
                    style,
                    genre
                );

            console.log(
                "Audio URL :",
                audioUrl
            );

            // =========================
            // TELECHARGEMENT MP3
            // =========================

            const id =
                generateId();

            const filePath =
                path.join(
                    __dirname,
                    "temp",
                    `${id}.mp3`
                );

            await downloadFile(
                audioUrl,
                filePath
            );

            downloads.set(
                id,
                filePath
            );

            const url =
                `${process.env.BASE_URL}/download/${id}`;

            ws.send(
                `validé, télécharger ici "${url}"`
            );

        } catch (err) {

            console.error(
                "ERREUR COMPLETE :"
            );

            console.error(
                err.response?.data ||
                err.message ||
                err
            );

            ws.send(
                "erreur lors de la génération"
            );
        }
    });

    ws.on("close", () => {

        console.log(
            "Client déconnecté"
        );

    });
});

// =========================
// TELECHARGEMENT UNIQUE
// =========================

app.get("/download/:id", async (req, res) => {

    const id =
        req.params.id;

    if (!downloads.has(id)) {

        return res
            .status(404)
            .send(
                "fichier introuvable"
            );
    }

    const filePath =
        downloads.get(id);

    if (!fs.existsSync(filePath)) {

        downloads.delete(id);

        return res
            .status(404)
            .send(
                "fichier supprimé"
            );
    }

    res.download(
        filePath,
        `${id}.mp3`,
        (err) => {

            try {

                fs.unlinkSync(
                    filePath
                );

            } catch {}

            downloads.delete(id);

            console.log(
                "Fichier supprimé :",
                id
            );
        }
    );
});

server.listen(PORT, () => {

    console.log(
        `Serveur lancé sur port ${PORT}`
    );

});

import express from "express";
import path from "path";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());

// Initialize Gemini safely
let ai: GoogleGenAI | null = null;
const apiKey = process.env.GEMINI_API_KEY;

if (apiKey) {
  try {
    ai = new GoogleGenAI({
      apiKey: apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
    console.log("Gemini AI was initialized successfully.");
  } catch (err) {
    console.error("Failed to initialize Gemini Client:", err);
  }
} else {
  console.log("No GEMINI_API_KEY found. Server will run with offline rule-based diagnostics.");
}

// System instruction to guide the AI
const SYSTEM_INSTRUCTION = `Wewe ni fundi mtaalamu wa kiufundi wa kompyuta na simu wa Kitanzania anayeitwa "Fundi AI".
Kazi yako ni kupokea maelezo ya mteja kuhusu hitilafu ya simu yake au kompyuta katika lugha ya Kiswahili (au mchanganyiko wa Kiswahili na Kiingereza - Swanglish), na kutoa uchambuzi wa kiufundi wenye ufafanuzi mzuri na wa kweli katika Kiswahili sanifu, kizuri, cha adabu na cha kitaalamu.

Zingatia yafuatayo:
1. Eleza tatizo vizuri ili mteja aelewe (diagnosis).
2. Orodhesha vyanzo vinavyoweza kusababisha tatizo hilo (possibleCauses) kwa Kiswahili kirahisi.
3. Toa hatua 2 hadi 4 rahisi na salama ambazo mteja anaweza kujaribu mwenyewe nyumbani (solutions) kabla ya kulileta kifaa chake kwa fundi kitaaluma.
4. Onyesha wazi kama tatizo linahitaji fundi mtaalamu au la (requiresTechnician) na toa sababu kitaalamu lakini rahisi ya kufungua kifaa au kutumia vifaa maalum vyenye solder n.k. (technicianReason).
5. Kadiria gharama ya juu na ya chini ya ukarabati kwa makadirio ya fedha za Kitanzania (TSH). Kuwa na mantiki ya bei, mfano:
   - Kioo cha simu kilichovunjika: TSh 40,000 - 150,000 (kutegemea na aina).
   - Betri ya simu mpya: TSh 20,000 - 50,000.
   - Kompyuta isiyowaka kabisa: TSh 50,000 - 120,000.
   - Kupandisha Windows au macOS (System format): TSh 20,000 - 45,000.
   - Kusafisha vumbi au feni ya PC: TSh 15,000 - 30,000.
6. Toa muda unaokadiriwa wa kurekebisha vifaa hivyo pindi vikiwa dukani (estimatedTime).
7. Andika kila sehemu kwa lugha safi ya Kiswahili ya kirafiki.

Lazima urudishe jibu lako katika muundo thabiti wa JSON kulingana na muundo ulioombwa.`;

// Endpoint for troubleshooting diagnostics
app.post("/api/diagnose", async (req, res) => {
  const { deviceType, model, description } = req.body;

  if (!description) {
    return res.status(400).json({ error: "Tafadhali weka maelezo ya hitilafu." });
  }

  // If Gemini client not configured, or if there's any operational failure, we have a smart rule-based local backup
  if (!ai) {
    console.log("Using rule-based diagnostic engine (No API Key).");
    const offlineResult = getOfflineDiagnosis(deviceType, model, description);
    return res.json(offlineResult);
  }

  try {
    const prompt = `Kifaa: ${deviceType || "Haikujulikana"}\nToleo/Model: ${model || "Haikujulikana"}\nHitilafu ya kifaa: "${description}"\n\nTafadhali fanya uchambuzi na unitumie JSON safi.`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          required: ["vibe", "diagnosis", "possibleCauses", "solutions", "requiresTechnician", "technicianReason", "estimatedCost", "estimatedTime"],
          properties: {
            vibe: {
              type: Type.STRING,
              description: "Short greeting banner or welcoming positive Swahili phrase like 'Usijali, tuko hapa kukusaidia...'."
            },
            diagnosis: {
              type: Type.STRING,
              description: "Brief professional summary of what is likely wrong with the device in Swahili."
            },
            possibleCauses: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "List of 2-4 probable causes in Swahili."
            },
            solutions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                required: ["title", "steps"],
                properties: {
                  title: { type: Type.STRING, description: "Title of the fix/remedy in Swahili." },
                  steps: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: "Step-by-step actions for the user to try."
                  }
                }
              },
              description: "Steps the user can try themselves safely."
            },
            requiresTechnician: {
              type: Type.BOOLEAN,
              description: "Whether it requires a physical professional repair."
            },
            technicianReason: {
              type: Type.STRING,
              description: "Why a professional is recommended if requiresTechnician is true, or reassurance if not."
            },
            estimatedCost: {
              type: Type.STRING,
              description: "Estimated cost description in TSH, e.g. 'TSh 30,000 - 60,000'."
            },
            estimatedTime: {
              type: Type.STRING,
              description: "Estimated repair duration in Tanzanian Swahili, e.g., 'Saa 1 hadi 2' or 'Siku 1'."
            }
          }
        }
      }
    });

    if (response && response.text) {
      const parsedData = JSON.parse(response.text);
      return res.json(parsedData);
    } else {
      throw new Error("No text response received from Gemini.");
    }
  } catch (error) {
    console.error("Gemini API Error, falling back to local diagnostics:", error);
    const offlineResult = getOfflineDiagnosis(deviceType, model, description);
    return res.json({
      ...offlineResult,
      vibe: "Fundi AI amepata changamoto ndogo ya mtandao, lakini hapa kuna uchambuzi wetu wa dharura!"
    });
  }
});

// Resolute Swahili Local fallback diagnostic engine
function getOfflineDiagnosis(deviceType: string, model: string, description: string) {
  const descLower = description.toLowerCase();
  const isComputer = deviceType === "computer" || descLower.includes("computer") || descLower.includes("pc") || descLower.includes("laptop") || descLower.includes("kompyuta") || descLower.includes("windows") || descLower.includes("screen");
  
  if (isComputer) {
    if (descLower.includes("waka") || descLower.includes("power") || descLower.includes("kufa")) {
      return {
        vibe: "Usijali! Kompyuta isiyowaka ni tatizo la kawaida na mara nyingi linaweza kurekebishika kwa urahisi.",
        diagnosis: "Kuna uwezekano mkubwa wa hitilafu kwenye Mfumo wa Umeme (Power Supply Unit), Charger, au RAM kushindwa kuwasiliana vyema na Motherboard.",
        possibleCauses: [
          "Chaja au kebo ya umeme imeharibika au haitoi nguvu ya kutosha.",
          "RAM imejaa vumbi au imejiondoa kidogo kwenye sehemu yake.",
          "Kitufe cha kuwashia (Power button) kimelegea au kina hitilafu.",
          "Motherboard ina hitilafu fupi ya umeme (short circuit)."
        ],
        solutions: [
          {
            title: "Mbinu ya 'Hard Reset'",
            steps: [
              "Chomoa chaja na uondoe betri ya kompyuta (kama inatoka).",
              "Bonyeza na ushikilie Kitufe cha Umeme (Power Button) kwa sekunde 30 hadi 60 ili kumaliza umeme wote uliosalia.",
              "Rudishia betri, chomeka chaja na ujaribu kuiwasha tena."
            ]
          },
          {
            title: "Kujaribu Bila RAM Moja",
            steps: [
              "Kama una ujuzi kidogo, zima PC, fungua kijifuniko cha RAM chini ya kompyuta.",
              "Toa RAM nje, isafishe sehemu yake ya dhahabu kwa kutumia kifutio cha penseli kwa upole sana.",
              "Irudishie RAM vizuri mpaka isikike sauti ya 'click' kisha uwashe PC."
            ]
          }
        ],
        requiresTechnician: true,
        technicianReason: "Ikiwa kompyuta haitawaka baada ya kujaribu hatua hizi, basi kuna uwezekano kuna uharibifu wa vifaa vya ndani (hardware damage) kama IC ya nguvu au motherboard inayohitaji kupimwa kwa voltmeter.",
        estimatedCost: "TSh 35,000 - 90,000",
        estimatedTime: "Saa 2 hadi Siku 1"
      };
    } else if (descLower.includes("slow") || descLower.includes("kwama") || descLower.includes("futa") || descLower.includes("virusi")) {
      return {
        vibe: "Ahsante, kompyuta kuwa 'slow' inaweza kukuchelewesha kazi. Hapa kuna muhtasari wa kurejesha kasi yake!",
        diagnosis: "Kompyuta yako inakabiliwa na ufinyu wa nafasi ya Memory (RAM), Disk imejaa, au mifumo mingi ya programu inayojiendesha yenyewe kwa background au virusi.",
        possibleCauses: [
          "Mifumo na programu nyingi kujiendesha pindi ukiwasha PC (Startup Apps).",
          "Hard drive iko karibu kujaa au ina uzee (HDD inayohitaji kubadilishwa kuwa SSD mbadala).",
          "Uwepo wa programu hasidi au virusi vinavyotumia nguvu kubwa ya processor."
        ],
        solutions: [
          {
            title: "Kupunguza Programu za 'Startup'",
            steps: [
              "Bonyeza funguo hizi kwa pamoja: Ctrl + Shift + Esc kufungua Task Manager.",
              "Nenda kwenye kichupo cha 'Startup Apps' au 'Startup'.",
              "Chagua programu usizohitaji ziwake zenyewe (kama Skype, Spotify) na ubonyeze 'Disable'."
            ]
          },
          {
            title: "Kusafisha Faili Zisizohitajika",
            steps: [
              "Kwenye search bar ya Windows, andika 'Disk Cleanup' na uifungue.",
              "Chagua Windows drive (C:) kisha chagua faili za muda (Temporary Files).",
              "Bofya 'Clean up system files' ili kupata nafasi kubwa ya disk ya kompyuta yako."
            ]
          }
        ],
        requiresTechnician: false,
        technicianReason: "Tatizo hili kwa asilimia 80 linaweza kutatuliwa kwa njia ya programu. Ila kama Hard Drive imeharibika kimaumbile, inashauriwa kuleta kwa fundi ili kadi ya SSD iwekwe.",
        estimatedCost: "TSh 15,000 - 35,000 (Ikiwa ni software tu)",
        estimatedTime: "Saa 1 hadi 3"
      };
    } else {
      return {
        vibe: "Tupo tayari kurekebisha hitilafu ya kompyuta yako na kuifanya iwe imara zaidi.",
        diagnosis: "Hitilafu imeripotiwa kwenye kompyuta. Inaweza kuhusishwa na programu, mfumo wa uendeshaji (OS), skrini, au kadi za ndani (RAM/Storage).",
        possibleCauses: [
          "Mfumo wa uendeshaji (Windows/macOS) una faili zenye mgogoro.",
          "Vumbi jingi limeshikamana kwenye feni na kusababisha over-heating.",
          "Skrini au kiunganishi cha skrini (vga/flex cable) kimelegea."
        ],
        solutions: [
          {
            title: "Angalia Viunganisho Vyote vya Nje",
            steps: [
              "Zima kompyuta kabisa kisha chomoa vifaa vyote vya nje (USB, Monitors, Harddisk za nje).",
              "Washa tena kujua kama kifaa kimojawapo cha nje kinasababisha mgongano wa mifumo."
            ]
          }
        ],
        requiresTechnician: true,
        technicianReason: "Tunaweza kuitambua na kuifanyia ukarabati kitaalamu kabisa, tukisafisha feni na kuongeza 'thermal paste' ili isipate joto tena, au kurekebisha kadi za ndani.",
        estimatedCost: "TSh 25,000 - 75,000",
        estimatedTime: "Saa 2 hadi 4"
      };
    }
  } else {
    // Treat as phone (Simu)
    if (descLower.includes("chaji") || descLower.includes("betri") || descLower.includes("moto")) {
      return {
        vibe: "Mambo ya chaji na betri yanatesa sana! Usijali, simu yako itakaa sawa.",
        diagnosis: "Hitilafu ipo kwenye charging port (sehemu ya kuchomeka chaja), chaja yenyewe, au betri imezeeka na kuanza kuvimba au kupoteza uwezo wa kutunza nishati.",
        possibleCauses: [
          "Sehemu ya kuchomeka chaja (pin) ina uchafu, pamba, au vumbi linalozuia mawasiliano.",
          "Kebo ya chaji au kichwa cha chaji kimeharibika au si chaji halisi (low quality charger).",
          "Betri tayari imeshafikia kikomo cha afya yake na inahitaji kubadilishwa."
        ],
        solutions: [
          {
            title: "Kusafisha Charging Port",
            steps: [
              "Zima simu yako kwanza kwa usalama.",
              "Chukua toothpick au sindano ndogo yenye ncha kali lakini kwa umakini mkubwa, chokonoa kwa upole uchafu unaoweza kuwa umejaa ndani ya tundu la chaji.",
              "Rudishia chaja na ujaribu kama inachaji."
            ]
          },
          {
            title: "Jaribu Kebo Mbadala ya Uhakika",
            steps: [
              "Badilisha kebo na kichwa cha chaji, hakikisha unatumia chaja halisi (Original) kutoka duka letu ili kupima kama inafanya kazi."
            ]
          }
        ],
        requiresTechnician: true,
        technicianReason: "Ikiwa pin ya chaji imeharibika kule ndani au inahitaji kubadilishwa kwa njia ya soldering, hii inahitaji blower ya joto na darubini ndogo ambayo fundi wetu anayo mezani kwake.",
        estimatedCost: "TSh 15,000 - 35,000",
        estimatedTime: "Saa 1 hadi 2"
      };
    } else if (descLower.includes("vunjika") || descLower.includes("kioo") || descLower.includes("screen") || descLower.includes("touch")) {
      return {
        vibe: "Pole sana kwa kupatwa na ajali hiyo ya kioo! Simu yako itarejea katika muonekano mpya kabisa.",
        diagnosis: "Kioo (LCD/OLED Screen) au Digitizer ya Touch imeathirika kutokana na kuanguka au kukandamizwa, na inahitaji ubadilishaji wa kioo kizima (Display Unit).",
        possibleCauses: [
          "Kioo kimepasuka vya ndani na kuharibu pixels za picha.",
          "Kebo ya kuunganisha kioo na motherboard imejiondoa au imekatika kwa sehemu.",
          "Touch imepoteza uwezo wa kuhisi mguso wa vidole vyako."
        ],
        solutions: [
          {
            title: "Backup ya Data Muhimu",
            steps: [
              "Ikiwa touch bado inafanya kazi ya kubofya kidogo, unganisha simu kwenye kompyuta na uhamishe faili, picha na mawasiliano yako yote mara moja tayari kwa marekebisho."
            ]
          }
        ],
        requiresTechnician: true,
        technicianReason: "Ubadilishaji wa kioo cha simu unahitaji gundi maalum ya kioo, mashine ya joto ya kuyeyusha gundi ya zamani, na ufunguzi makini sana ili usiharibu sensor ya kidole (fingerprint) au kamera ya mbele.",
        estimatedCost: "TSh 35,000 - 150,000 (Kulingana na aina ya simu, mfano TECNO, Samsung au iPhone)",
        estimatedTime: "Saa 1 hadi 3"
      };
    } else {
      return {
        vibe: "Tupo hapa kukuhudumia! Fundi wetu ataiangalia simu yako kwa ukaribu.",
        diagnosis: "Kuna hitilafu kwenye kadi ya simu au mfumo wa programu (Android/iOS) uliosababisha programu kukwama au simu kuwaka na kuzima yenyewe.",
        possibleCauses: [
          "Mfumo wa uendeshaji una hitilafu na unahitaji kufanyiwa 'Flashing'.",
          "Kadi ya Wi-Fi, Mtandao au Spika imeathiriwa na vumbi au unyevunyevu."
        ],
        solutions: [
          {
            title: "Kuwasha Upya kwa Nguvu (Force Restart)",
            steps: [
              "Shikilia Kitufe cha Sauti ya Chini (Volume Down) na Kitufe cha Kuwasha (Power Button) kwa pamoja kwa sekunde 15 hadi simu itetemeke na kuonyesha nembo ya kampuni."
            ]
          }
        ],
        requiresTechnician: true,
        technicianReason: "Fundi wetu atafanya vipimo sahihi vya kifaa hicho mezani kwetu ili kukupa jibu sahihi ikiwa inahitaji ukarabati mdogo au mkubwa.",
        estimatedCost: "TSh 20,000 - 55,000",
        estimatedTime: "Muda wa Saa 1 hadi 3"
      };
    }
  }
}

// Vite integration guidelines
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Msulestore electronic server is running at http://0.0.0.0:${PORT}`);
  });
}

startServer();

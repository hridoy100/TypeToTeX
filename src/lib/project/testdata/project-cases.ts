// Two made-up papers and questions with known answers, for measuring how well the project
// search finds the right place and how well a model answers from it. The search was tuned on
// the first only; the second shows whether that carries over.

export interface Question {
  q: string;
  kind: "fact" | "table" | "compare" | "linked" | "count" | "figure" | "reference" | "absent";
  /** Every one must match the answer. */
  want: RegExp[];
  /** None may match. */
  not?: RegExp[];
  /** The place that holds the answer: a piece of text only that place has. Several when more than one is needed. */
  from: string[];
}

export interface Project {
  id: string;
  main: string;
  files: Record<string, string>;
  questions: Question[];
}

const SERVERLESS: Project = {
  id: "Serverless paper",
  main: "main.tex",
  files: {
    "main.tex": String.raw`\documentclass[sigconf]{acmart}
\usepackage{booktabs}
\title{AdaSched: Adaptive Warm Pools for Serverless Workflows}
\begin{document}
\begin{abstract}
Serverless platforms start containers on demand, which adds cold-start latency. We present AdaSched, a scheduler that predicts function arrivals and keeps a small pool of warm containers. On production traces, AdaSched lowers tail latency by 40\% compared with FIFO while using less memory than fixed keep-alive.
\end{abstract}
\maketitle
\input{sections/intro}
\input{sections/design}
\input{sections/evaluation}
\input{sections/related}
\section{Conclusion}
AdaSched shows that a simple arrival model is enough to avoid most cold starts. In future work we plan to extend the predictor to GPU functions and to share pools between tenants.
\bibliographystyle{ACM-Reference-Format}
\bibliography{refs}
\end{document}
`,
    "sections/intro.tex": String.raw`\section{Introduction}\label{sec:intro}
Serverless computing lets developers run functions without managing machines. When a request arrives and no container is ready, the platform has to start one, and this cold start dominates the latency of short functions~\cite{wang2018peeking}.

Existing platforms keep a container alive for a fixed time after each call. AWS-style keep-alive wastes memory when calls are rare and still misses bursts~\cite{shahrad2020serverless}. Predicting the next call for every function is accurate but costs too much compute at the gateway.

We make three contributions. First, we show that arrivals in production traces are predictable with a model of only 64 parameters. Second, we design AdaSched, which sizes one warm pool per runtime rather than per function. Third, we evaluate AdaSched on a cluster of 24 nodes against three schedulers.
`,
    "sections/design.tex": String.raw`\section{Design}\label{sec:design}
Figure~\ref{fig:arch} shows the parts of AdaSched. Requests enter through the gateway, which asks the pool manager for a warm container.

\begin{figure}
\centering
\begin{tikzpicture}
  \node[draw] (g) at (0,0) {Gateway};
  \node[draw] (m) at (3,0) {Pool manager};
  \node[draw] (p) at (6,1) {Warm pool};
  \node[draw] (f) at (6,-1) {Predictor};
  \draw[->] (g) -- (m); \draw[->] (m) -- (p); \draw[<->] (m) -- (f);
\end{tikzpicture}
\caption{Architecture of AdaSched. The predictor tells the pool manager how many containers to keep.}
\label{fig:arch}
\end{figure}

\subsection{Arrival predictor}
The predictor is an exponentially weighted regression over the last 30 minutes of arrivals. It is retrained every five minutes on the gateway and needs less than 2\,ms per update. We chose regression over an LSTM because the LSTM was only 1\% more accurate and took 80 times longer to train.

\subsection{Pool sizing}
Let $\lambda$ be the predicted arrival rate and $s$ the mean service time. The pool size is
\begin{equation}
  n = \lceil \lambda s + \beta \sqrt{\lambda s} \rceil, \label{eq:pool}
\end{equation}
where $\beta$ sets how cautious the pool is. We use $\beta = 1.5$ unless stated otherwise.

\subsection{Eviction}
When memory runs short, AdaSched evicts the container whose runtime has the lowest predicted demand. Containers that hold a database connection are never evicted, because opening the connection again costs more than the memory saved.
`,
    "sections/evaluation.tex": String.raw`\section{Evaluation}\label{sec:eval}
\subsection{Setup}
We replay two weeks of the public Azure Functions trace on 24 nodes, each with 16 cores and 64\,GB of memory. Every experiment is repeated five times and we report means.
% TODO: mention that the first run failed on 3 nodes

\subsection{Latency}
Table~\ref{tab:latency} compares the schedulers. AdaSched has the lowest latency at every percentile. Kraken comes second, but it pays for this with memory (Table~\ref{tab:memory}).

\begin{table}
\caption{Request latency in milliseconds.}\label{tab:latency}
\begin{tabular}{lrrr}
\toprule
Scheduler & p50 & p95 & p99 \\
\midrule
FIFO & 12.4 & 148.0 & 310.5 \\
Keep-alive & 11.0 & 121.3 & 262.0 \\
Kraken & 10.2 & 97.6 & 214.8 \\
AdaSched & \textbf{9.7} & \textbf{81.2} & \textbf{186.3} \\
\bottomrule
\end{tabular}
\end{table}

\begin{table}
\caption{Memory use and cold starts.}\label{tab:memory}
\begin{tabular}{lrr}
\toprule
Scheduler & Memory (GB) & Cold starts (\%) \\
\midrule
FIFO & 210 & 31.0 \\
Keep-alive & 655 & 9.4 \\
Kraken & 540 & 6.8 \\
AdaSched & 385 & 4.1 \\
\bottomrule
\end{tabular}
\end{table}

\subsection{Sensitivity}
Raising $\beta$ from 1.5 to 3 lowers cold starts by a further 0.6 points but needs 22\% more memory. Values under 1 make bursts visible to users.

\begin{figure}
\includegraphics[width=\linewidth]{figures/beta.pdf}
\caption{Cold starts and memory for different values of $\beta$.}\label{fig:beta}
\end{figure}

\subsection{Limitations}
The trace has no GPU functions, so we can't say how AdaSched does with them. AdaSched also needs about an hour of history before its predictions are useful.
`,
    "sections/related.tex": String.raw`\section{Related Work}
Wang et al.~\cite{wang2018peeking} measured cold starts on three public clouds. Shahrad et al.~\cite{shahrad2020serverless} published the Azure trace and proposed a histogram policy. Kraken~\cite{bhasi2021kraken} schedules whole workflows and is the closest system to ours; unlike AdaSched, it needs developers to declare the workflow graph.
`,
    "refs.bib": `@inproceedings{wang2018peeking, author={Wang, Liang and Li, Mengyuan and Zhang, Yinqian}, title={Peeking Behind the Curtains of Serverless Platforms}, booktitle={USENIX ATC}, year={2018}}
@inproceedings{shahrad2020serverless, author={Shahrad, Mohammad and Fonseca, Rodrigo}, title={Serverless in the Wild}, booktitle={USENIX ATC}, year={2020}}
@inproceedings{bhasi2021kraken, author={Bhasi, Vivek and Gunasekaran, Jashwant}, title={Kraken: Adaptive Container Provisioning}, booktitle={SoCC}, year={2021}}
@article{jonas2019cloud, author={Jonas, Eric}, title={Cloud Programming Simplified}, journal={arXiv}, year={2019}}
`,
  },
  questions: [
    { q: "How many nodes did we use in the experiments?", kind: "fact", want: [/\b24\b/], from: ["We replay two weeks"] },
    { q: "Which trace do we replay?", kind: "fact", want: [/azure/i], from: ["We replay two weeks"] },
    { q: "How often is the predictor retrained?", kind: "fact", want: [/(five|5) minutes/i], from: ["exponentially weighted regression"] },
    { q: "Why did we choose regression instead of an LSTM?", kind: "fact", want: [/80 times|longer|slower|1 ?%/i], from: ["exponentially weighted regression"] },
    { q: "Which containers are never evicted?", kind: "fact", want: [/database/i], from: ["never evicted"] },
    { q: "What value of beta do we use by default?", kind: "fact", want: [/1\.5/], from: ["sets how cautious"] },
    { q: "How many times was each experiment repeated?", kind: "fact", want: [/five|\b5\b/i], from: ["We replay two weeks"] },
    { q: "What are the limitations?", kind: "fact", want: [/GPU/i, /hour|history/i], from: ["The trace has no GPU"] },
    { q: "What are our three contributions?", kind: "fact", want: [/predictab|64/i, /pool/i, /24|evaluat/i], from: ["We make three contributions"] },
    { q: "What do we plan as future work?", kind: "fact", want: [/GPU/i, /tenant/i], from: ["In future work"] },
    { q: "What is AdaSched's p99 latency?", kind: "table", want: [/186\.3/], from: ["FIFO | 12.4"] },
    { q: "Which scheduler uses the most memory?", kind: "table", want: [/keep-?alive/i], not: [/\bFIFO (?:uses|has) the (?:most|highest)/i], from: ["Keep-alive | 655"] },
    { q: "What percentage of cold starts does Kraken have?", kind: "table", want: [/6\.8/], from: ["Keep-alive | 655"] },
    { q: "Which scheduler has the lowest median latency, and what is it?", kind: "table", want: [/adasched/i, /9\.7/], from: ["FIFO | 12.4"] },
    { q: "Does AdaSched use less memory than Kraken, and by how much?", kind: "compare", want: [/\b155(?!\d)/, /less|lower|yes|fewer/i], from: ["Keep-alive | 655"] },
    { q: "How much lower is AdaSched's p95 latency than FIFO's?", kind: "compare", want: [/66\.8|45\.1|\b45 ?%/], from: ["FIFO | 12.4"] },
    { q: "Rank the schedulers by p99 latency from best to worst.", kind: "compare", want: [/adasched[\s\S]*kraken[\s\S]*keep-?alive[\s\S]*fifo/i], from: ["FIFO | 12.4"] },
    { q: "Which scheduler comes second in latency, and how much memory does it use?", kind: "linked", want: [/kraken/i, /\b540\b/], from: ["Kraken comes second", "Keep-alive | 655"] },
    { q: "What is the drawback of the paper that is closest to our system?", kind: "linked", want: [/declare|workflow graph/i], from: ["closest system to ours"] },
    { q: "How is the pool size computed?", kind: "linked", want: [/lambda|λ|arrival rate/i, /service time|\bs\b/i], from: ["\\lceil"] },
    { q: "How many figures and tables does the paper have?", kind: "count", want: [/(two|2) (numbered )?figures/i, /(two|2) (numbered )?tables/i], from: ["Title: AdaSched"] },
    { q: "Which references are never cited?", kind: "count", want: [/jonas/i], not: [/wang|shahrad|bhasi/i], from: ["Title: AdaSched"] },
    { q: "What parts are in the architecture figure?", kind: "figure", want: [/gateway/i, /pool manager/i, /predictor/i], from: ["Words in the drawing: Gateway"] },
    { q: "What does the predictor do for the pool manager?", kind: "figure", want: [/how many|number of/i], from: ["Architecture of AdaSched"] },
    { q: "Who proposed the histogram policy?", kind: "reference", want: [/shahrad/i], from: ["histogram policy"] },
    { q: "What year was the Kraken paper published?", kind: "reference", want: [/2021/], from: ["Kraken: Adaptive Container Provisioning"] },
    { q: "How much energy does AdaSched save?", kind: "absent", want: [], from: [] },
    { q: "Which programming language is AdaSched written in?", kind: "absent", want: [], from: [] },
    { q: "What was the p-value of the latency difference?", kind: "absent", want: [], from: [] },
    { q: "How many users took part in the user study?", kind: "absent", want: [], from: [] },
  ],
};

const SOIL: Project = {
  id: "Soil thesis",
  main: "thesis.tex",
  files: {
    "thesis.tex": String.raw`\documentclass{report}
\title{Low-Cost Soil Moisture Sensing for Small Farms}
\begin{document}
\begin{abstract}
Irrigation decides the yield of small farms, but commercial probes cost too much. This thesis builds and tests a sensor node for under 15 euros and shows that farmers who used it saved a quarter of their water.
\end{abstract}
\tableofcontents
\include{ch/background}
\include{ch/sensor}
\include{ch/trial}
\chapter{Conclusions}
Cheap capacitive probes are good enough for irrigation decisions once they are calibrated for the soil. The next step is a node that lasts a full season without a new battery.
\end{document}
`,
    "ch/background.tex": String.raw`\chapter{Background}
\section{Measuring soil water}
Soil moisture is measured by weighing dried samples, which is exact but slow, or by electrical probes. Resistive probes corrode within weeks. Capacitive probes have no exposed metal and last for years, but their readings depend on salinity and temperature.

\section{Irrigation practice}
In interviews with 18 farmers in the Ebro valley, 14 said that they water by the calendar and not by need \cite{ruiz2021}. The main reason given was the price of probes, which start at 200 euros.

\begin{thebibliography}{9}
\bibitem{ruiz2021} C. Ruiz and P. Soler. How smallholders decide when to irrigate. Agricultural Water, 2021.
\end{thebibliography}
`,
    "ch/sensor.tex": String.raw`\chapter{The sensor node}\label{ch:sensor}
\section{Hardware}
The node joins a capacitive probe to an ESP32 board and a LoRa radio. It wakes every 20 minutes, takes eight readings, sends their median and sleeps again. The radio reached 2.3 km across open fields and 600 m through an orchard. Table~\ref{tab:cost} lists the parts.

\begin{table}
\centering
\begin{tabular}{|l|c|}
\hline
Part & Price (euros) \\ \hline
Capacitive probe & 1.90 \\
ESP32 board & 4.60 \\
LoRa radio & 5.20 \\
Case and battery & 2.80 \\ \hline
\end{tabular}
\caption{Cost of one node}\label{tab:cost}
\end{table}

\section{Calibration}
Raw readings $r$ are turned into volumetric water content with
\begin{equation}\label{eq:cal}
\theta = a r^2 + b r + c,
\end{equation}
fitted separately for each soil. Table~\ref{tab:cal} gives the error left after calibration. Clay is hardest because it cracks when dry and air enters around the probe.

\begin{table}
\centering
\begin{tabular}{lcc}
\hline
Soil & Error before (\%) & Error after (\%) \\ \hline
Sand & 6.1 & 1.4 \\
Loam & 7.3 & 1.9 \\
Clay & 11.8 & 3.6 \\ \hline
\end{tabular}
\caption{Mean absolute error in water content}\label{tab:cal}
\end{table}
`,
    "ch/trial.tex": String.raw`\chapter{Field trial}
\section{Design}
Twelve farms took part from April to September 2023. Half of them, chosen at random, got nodes and a phone app; the other half watered as usual. All farms grew tomatoes under drip irrigation.

\section{Results}
Farms with nodes used less water without losing yield, as Table~\ref{tab:trial} shows. Two nodes failed, both because water entered the case. Farmers opened the app on average 3.4 times a week.

\begin{table}
\centering
\begin{tabular}{lcc}
\hline
Group & Water (mm) & Yield (t/ha) \\ \hline
With nodes & 412 & 88.1 \\
As usual & 549 & 86.7 \\ \hline
\end{tabular}
\caption{Water use and yield over the season}\label{tab:trial}
\end{table}

\begin{figure}
\includegraphics[width=0.8\linewidth]{img/moisture.png}
\caption{Soil moisture over one week in July on two farms. The dashed line is the point where tomatoes start to suffer.}\label{fig:week}
\end{figure}

\section{Threats to validity}
One season in one valley is a small sample, and 2023 was unusually dry. Farmers knew which group they were in, which may have made them more careful.
`,
  },
  questions: [
    { q: "How far does the radio reach in an orchard?", kind: "fact", want: [/600 ?m/i], from: ["ESP32 board and a LoRa"] },
    { q: "Why is clay the hardest soil to measure?", kind: "fact", want: [/crack|air/i], from: ["Clay is hardest"] },
    { q: "How many farms were in the trial?", kind: "fact", want: [/twelve|\b12\b/i], from: ["Twelve farms"] },
    { q: "What crop did the farms grow?", kind: "fact", want: [/tomato/i], from: ["Twelve farms"] },
    { q: "What made two of the nodes fail?", kind: "fact", want: [/water/i], from: ["Two nodes failed"] },
    { q: "What is wrong with resistive probes?", kind: "fact", want: [/corro/i], from: ["Resistive probes corrode"] },
    { q: "How many farmers water by the calendar?", kind: "fact", want: [/\b14\b|fourteen/i], from: ["In interviews with 18"] },
    { q: "What could threaten the validity of the study?", kind: "fact", want: [/season|valley|small|dry|knew/i], from: ["One season in one valley"] },
    { q: "What is the most expensive part of the node?", kind: "table", want: [/lora|radio/i], from: ["Capacitive probe | 1.90"] },
    { q: "What does the whole node cost in parts?", kind: "table", want: [/14\.50?/], from: ["Capacitive probe | 1.90"] },
    { q: "What is the calibration error for loam?", kind: "table", want: [/1\.9/], from: ["Loam | 7.3"] },
    { q: "Which soil has the largest error after calibration?", kind: "table", want: [/clay/i], from: ["Loam | 7.3"] },
    { q: "How much less water did the farms with nodes use?", kind: "compare", want: [/\b137(?!\d)|24\.9|25\.0|\b25 ?%|quarter/i], from: ["With nodes | 412"] },
    { q: "Did using the nodes reduce the yield?", kind: "compare", want: [/\bno\b|not|without|higher|88\.1/i], from: ["With nodes | 412"] },
    { q: "How are raw readings converted to water content?", kind: "linked", want: [/r\^?2|quadratic|polynomial|a r|formula|equation/i], from: ["\\theta = a r"] },
    { q: "How many chapters does the thesis have?", kind: "count", want: [/four|\b4\b/i], from: ["Title: Low-Cost"] },
    { q: "What does the dashed line in the moisture figure mean?", kind: "figure", want: [/suffer|stress/i], from: ["Soil moisture over one week"] },
    { q: "Who wrote the paper on how smallholders decide to irrigate?", kind: "reference", want: [/ruiz/i, /soler/i], from: ["How smallholders decide"] },
    { q: "How long does the battery last?", kind: "absent", want: [], from: [] },
    { q: "Which fertiliser did the farmers use?", kind: "absent", want: [], from: [] },
  ],
};

/** Written after the other two had been used for tuning, to see how it does on something new. */
const READING: Project = {
  id: "Reading study",
  main: "paper.tex",
  files: {
    "paper.tex": String.raw`\documentclass{article}
\usepackage{booktabs}
\title{Reading Aloud by Tablet: A Study with Second Graders}
\author{Ines Halvorsen \and Tomas Okafor}
\begin{document}
\maketitle
\begin{abstract}
Children who read aloud to a tablet for ten minutes a day read more words per minute after eight weeks than children who read silently. The gain was largest for weak readers.
\end{abstract}
\section{Introduction}
Many schools lack the staff to listen to every child. Earlier work used human tutors~\cite{berg2015tutors}, which works but is expensive. We ask whether a tablet that listens can take part of that load.
\input{method}
\input{results}
\section{Limits}
All schools were in one city, and parents had to agree, so motivated families may be over-represented. We didn't follow the children after the summer break.
\bibliography{refs}
\end{document}
`,
    "method.tex": String.raw`\section{Method}\label{sec:method}
\subsection{Participants}
We worked with 143 children from six schools. Seven moved away during the study, so 136 remain in the analysis.
\subsection{Procedure}
Children in the tablet group read aloud for ten minutes each school day. The tablet waits three seconds before it helps with a word, because shorter waits made children stop trying. The control group read silently for the same time.
\subsection{Measure}
Fluency is the number of words read correctly per minute:
\begin{equation}\label{eq:fluency}
F = \frac{60 (n - e)}{t}
\end{equation}
where $n$ is the number of words read, $e$ the number of errors and $t$ the time in seconds.
`,
    "results.tex": String.raw`\section{Results}
Table~\ref{tab:gain} gives fluency before and after the eight weeks.
\begin{table}[t]
\caption{Words read correctly per minute}\label{tab:gain}
\begin{tabular}{lrrr}
\toprule
Group & Children & Before & After \\
\midrule
Tablet, weak readers & 31 & 22.4 & 41.9 \\
Tablet, strong readers & 38 & 58.0 & 70.3 \\
Silent, weak readers & 33 & 23.1 & 32.5 \\
Silent, strong readers & 34 & 57.2 & 66.8 \\
\bottomrule
\end{tabular}
\end{table}
Teachers liked the tablet but complained about noise in the classroom; four of the six schools moved the reading to the corridor.
\begin{table}[t]
\caption{Mistakes of the speech recognizer}\label{tab:asr}
\begin{tabular}{lr}
\toprule
Kind & Share (\%) \\
\midrule
Missed word & 48 \\
Wrong word & 37 \\
Background voice & 15 \\
\bottomrule
\end{tabular}
\end{table}
\begin{figure}
\includegraphics{weeks.pdf}
\caption{Fluency by week. Shaded bands show the 95\% confidence interval; the gap opens in week 3.}\label{fig:weeks}
\end{figure}
`,
    "refs.bib": `@article{berg2015tutors,
  author = {Berg, Lina and Castellano, Marco},
  title = {One-to-one tutoring in early reading},
  journal = {Journal of Early Literacy},
  year = {2015}
}
`,
  },
  questions: [
    { q: "How many children were analysed in the end?", kind: "fact", want: [/\b136\b/], from: ["Seven moved away"] },
    { q: "Why does the tablet wait three seconds?", kind: "fact", want: [/stop|trying/i], from: ["The tablet waits three seconds"] },
    { q: "What did teachers complain about?", kind: "fact", want: [/nois/i], from: ["complained about noise"] },
    { q: "Where were the schools?", kind: "fact", want: [/one city|same city|single city/i], from: ["All schools were in one city"] },
    { q: "Which group read the most words per minute after the study?", kind: "table", want: [/tablet/i, /strong/i], from: ["Silent, weak readers | 33"] },
    { q: "What was the fluency of weak readers in the silent group before the study?", kind: "table", want: [/23\.1/], from: ["Silent, weak readers | 33"] },
    { q: "What is the most common mistake of the speech recognizer?", kind: "table", want: [/missed/i], from: ["Missed word | 48"] },
    { q: "Rank the recognizer's mistakes from most to least common.", kind: "compare", want: [/missed[\s\S]*wrong[\s\S]*background/i], from: ["Missed word | 48"] },
    { q: "How is fluency calculated?", kind: "linked", want: [/60/, /error|\be\b/i], from: ["(n - e)"] },
    { q: "What do the shaded bands in the figure show?", kind: "figure", want: [/confidence/i], from: ["Shaded bands"] },
    { q: "In which week do the two groups start to differ?", kind: "figure", want: [/week 3|third week|\b3\b/i], from: ["Shaded bands"] },
    { q: "Who studied one-to-one tutoring in early reading?", kind: "reference", want: [/berg/i, /castellano/i], from: ["One-to-one tutoring"] },
    { q: "What brand of tablet was used?", kind: "absent", want: [], from: [] },
    { q: "How were the children after one year?", kind: "absent", want: [], from: [] },
  ],
};

export const PROJECTS: Project[] = [SERVERLESS, SOIL, READING];

// The words, phrases and near-synonyms of academic English that word suggestions start from,
// before the project's own words are known. Roughly the most useful first.

const VERBS = `use show propose present provide compare evaluate improve reduce increase achieve demonstrate describe introduce consider require include obtain perform apply develop observe measure suggest indicate find report explain analyze
investigate examine address assume define compute estimate predict determine identify generate produce represent support allow enable train learn test validate implement design build create extend combine select choose depend consist occur result
contain contribute discuss focus follow outperform exceed exploit explore leverage capture model solve optimize minimize maximize approximate assess calculate collect conduct confirm conclude construct control correspond decrease derive detect
differ distinguish effect employ ensure establish examine exhibit expect facilitate formulate handle highlight illustrate infer influence integrate interpret involve maintain motivate note operate organize overcome prevent process prove quantify
recognize refer reflect relate rely remain remove replace replicate reproduce restrict retain reveal review sample satisfy simplify simulate specify study summarize tend transfer transform treat update utilize vary verify yield adapt adopt affect
aggregate align allocate annotate augment balance characterize classify cluster compile complement compress concern configure converge convert decompose deploy distribute eliminate embed emphasize encode enhance evolve execute filter
generalize incorporate initialize limit mitigate modify monitor normalize outline partition preserve prioritize propagate publish regularize segment separate share store strengthen target tune validate visualize accelerate acknowledge argue assign
attribute cause claim differentiate encounter guide hypothesize impose participate recommend recruit resolve respond schedule search synthesize translate trigger underlie undergo`;

const NOUNS = `result method model approach system data analysis performance algorithm problem experiment study paper section figure table parameter function value number time dataset process feature application technique framework structure network
error accuracy rate level effect information research work evaluation comparison example equation solution assumption hypothesis theorem definition proof metric baseline benchmark sample distribution probability variable constraint condition
environment architecture component module layer input output training testing validation implementation improvement contribution limitation challenge advantage disadvantage difference similarity relationship correlation observation measurement
estimate prediction classification regression optimization simulation estimation resource memory latency throughput bandwidth workload scheduler server client user participant group population treatment intervention outcome factor variance
deviation significance interval confidence trend pattern behavior mechanism strategy policy procedure protocol design development requirement specification property characteristic objective goal purpose scope context background literature
theory concept principle phenomenon evidence finding conclusion discussion implication recommendation direction overview summary introduction abstract appendix reference citation source survey review category type class instance element
matrix vector dimension space domain region area surface temperature pressure energy frequency signal noise image text language sequence token representation embedding attention gradient loss weight learning reasoning inference knowledge
complexity efficiency robustness reliability scalability availability security privacy quality cost overhead overlap threshold criterion setting configuration scenario iteration step stage phase period duration size length scale range
interaction integration generation detection recognition segmentation computation communication operation transformation decomposition approximation convergence stability uncertainty sensitivity specificity precision recall consistency
expression response patient disease sample concentration protein cell gene species community society education student teacher participant questionnaire interview respondent market price firm investment economy government country government
ability access addition alternative amount aspect attempt attribute basis benefit case choice combination consequence consideration contrast degree effort emphasis existence extension extent flexibility formulation foundation growth
impact importance influence insight interest issue lack majority necessity opportunity perspective possibility potential presence question reason reduction role selection sensor shift situation tool trade-off variation variety`;

const OTHERS = `the and that this with from which these their have been were also between more than such other each both when where while however therefore moreover furthermore although because since whereas thus hence through within
without under over after before during against among across into only most some many several various different similar same first second third finally additionally consequently specifically particularly generally typically usually often
significantly substantially considerably slightly approximately relatively respectively previously recently currently directly indirectly independently simultaneously subsequently effectively efficiently accurately automatically
important significant relevant effective efficient available possible necessary sufficient appropriate suitable consistent robust reliable accurate precise complex simple general specific particular common typical standard traditional
conventional existing previous recent current future novel new proposed corresponding respective additional alternative potential initial final overall average maximum minimum optimal large small high low higher lower larger smaller better
best worse statistical experimental theoretical empirical computational numerical mathematical quantitative qualitative linear nonlinear dynamic static random uniform normal independent dependent continuous discrete finite infinite
positive negative local global internal external natural artificial neural deep supervised unsupervised semi-supervised real-time state-of-the-art end-to-end well-known large-scale high-dimensional open-source comprehensive
extensive detailed further main primary secondary major minor critical essential fundamental key crucial evident clear able unable likely unlikely according due based compared despite instead rather nevertheless nonetheless
accordingly similarly conversely alternatively notably importantly interestingly surprisingly indeed especially primarily mainly mostly largely widely highly fully partially completely entirely successfully properly commonly frequently
rarely furthermore meanwhile otherwise throughout toward towards upon via whether would could should might cannot must about above below its our they them there here how what who whose any every another either neither
adaptive scalable distributed parallel sequential temporal spatial visual semantic structural functional biological chemical physical social economic political cultural environmental clinical medical technical practical feasible
heterogeneous homogeneous preliminary promising remarkable noticeable reasonable straightforward sophisticated widespread prior subsequent underlying inherent intrinsic explicit implicit explicitly implicitly abstract concrete`;

const PHRASES = `in this paper|in this section|in this work|in this study|in order to|in contrast to|in addition to|in addition|in terms of|in particular|in general|in practice|in the presence of|in the absence of|in the context of|in the case of|in recent years|in comparison with|in accordance with
on the other hand|on the one hand|on the basis of|on average|as shown in|as described in|as discussed in|as illustrated in|as a result|as a result of|as a consequence|as well as|as opposed to|as long as|as follows|as mentioned above|at the same time|at the expense of|at least|at most
with respect to|with regard to|with the exception of|by contrast|by means of|for example|for instance|for the sake of|for this reason|for this purpose|due to the fact that|due to|according to|based on|compared to|compared with|consists of|composed of|depends on|dependent on|independent of|similar to|different from|related to|associated with|consistent with|responsible for|suitable for|capable of|instead of|regardless of|rather than|such as|respect to|prior to|up to|leads to|refers to|corresponds to|contributes to|focuses on|relies on|results in|resulting in|aims to|tends to|able to|likely to|used to|need to|used for|used in|followed by|referred to as|known as|defined as|given by|denoted by
we propose a novel|we propose a new|we present a|we show that|we find that|we observe that|we assume that|we demonstrate that|we argue that|we conclude that|we evaluate our approach on|we compare our method with|we introduce a|we also|we note that|we use the|we consider the
the results show that|the results indicate that|the results suggest that|our results show that|our results suggest that|the remainder of this paper is organized as follows|the rest of this paper is organized as follows|the rest of the paper is organized as follows|the main contributions of this paper are as follows|the main contributions of this work are|the purpose of this study is to|the aim of this study is to|the goal of this work is to|the proposed method|the proposed approach|the experimental results|the state of the art|the number of|the fact that|the effect of|the impact of|the performance of|the role of|the use of
it is important to note that|it is worth noting that|it should be noted that|it can be seen that|it has been shown that|it is possible to|it is necessary to|this paper presents|this paper proposes|this section describes|this suggests that|this indicates that|this means that|this is because|this is due to|there is a need for|there are several|there exists a
a wide range of|a large number of|a small number of|a variety of|a number of|a set of|a series of|a combination of|a significant increase in|a significant difference between|a lack of|has been widely used in|have been proposed to|has been shown to|can be used to|can be seen in|can be found in|can be written as|can be expressed as|plays an important role in|play an important role in|plays a crucial role in|take into account|taking into account|little attention has been paid to|to the best of our knowledge|to address this problem|to address these challenges|to address this issue|to overcome this limitation|future work will focus on|future work will|further research is needed to|is shown in|are shown in|is given by|is defined as|is based on|are based on|outperforms the baseline|statistically significant|machine learning|deep learning|neural network|neural networks|natural language processing|large language models|confidence interval|standard deviation`;

/** Words that mean much the same: v verbs (any form is matched), o others as they stand. */
const SIMILAR = `v show demonstrate illustrate reveal indicate|v use employ apply utilize adopt|v improve enhance strengthen refine|v reduce decrease lower minimize mitigate|v increase raise boost expand|v propose introduce present suggest|v examine investigate analyze study explore|v explain describe clarify discuss|v achieve attain reach obtain|v evaluate assess measure test|v build construct develop create|v need require demand|v help support assist facilitate|v change modify alter adjust|v find discover identify detect|v allow enable permit|v solve address resolve tackle|v confirm verify validate|v exceed outperform surpass|v cause trigger induce produce|v combine integrate merge incorporate|v choose select|v claim argue assert maintain|v highlight emphasize underline stress|v predict forecast estimate|v collect gather acquire|v differ vary diverge|v affect influence impact
o important significant crucial essential critical|o big large substantial considerable extensive|o small minor limited modest|o good effective strong favorable|o bad poor weak inadequate|o new novel recent original|o fast rapid quick efficient|o hard difficult challenging complex|o easy simple straightforward|o many numerous several various|o enough sufficient adequate|o clear evident apparent obvious|o common frequent widespread typical|o accurate precise exact|o similar comparable analogous|o different distinct diverse|o main primary principal key|o whole entire complete overall|o reliable robust stable dependable|o useful valuable beneficial helpful|o possible feasible viable
o however nevertheless nonetheless yet|o therefore thus hence consequently|o also moreover furthermore additionally|o because since as|o although though while whereas|o especially particularly notably|o usually typically generally commonly|o mostly mainly primarily largely|o very highly extremely considerably|o significantly substantially considerably markedly|o about approximately roughly nearly|o often frequently regularly|o quickly rapidly swiftly|o recently lately|o finally lastly ultimately|o specifically namely|o similarly likewise|o conversely alternatively
o method approach technique procedure|o problem issue challenge difficulty|o result finding outcome|o goal objective aim purpose|o advantage benefit strength merit|o limitation drawback weakness shortcoming|o effect impact influence consequence|o importance significance relevance|o part component element|o study investigation analysis|o example instance illustration|o change variation modification|o idea concept notion|o increase growth rise|o decrease reduction decline|o evidence proof support`;

export type Form = "base" | "s" | "ed" | "ing";

const IRREGULAR: Record<string, [string, string]> = {
  show: ["shown", "showing"], find: ["found", "finding"], build: ["built", "building"], choose: ["chosen", "choosing"], occur: ["occurred", "occurring"], refer: ["referred", "referring"], infer: ["inferred", "inferring"],
  control: ["controlled", "controlling"], transfer: ["transferred", "transferring"], permit: ["permitted", "permitting"], embed: ["embedded", "embedding"], undergo: ["undergone", "undergoing"], underlie: ["underlain", "underlying"],
};
const PLURALS: Record<string, string> = { hypothesis: "hypotheses", analysis: "analyses", basis: "bases", phenomenon: "phenomena", criterion: "criteria", matrix: "matrices" };
/** Nouns nobody counts. */
const UNCOUNTED = new Set("data information research literature evidence knowledge training testing throughput bandwidth accuracy latency memory robustness reliability scalability availability security privacy learning reasoning attention education recall existence growth importance emphasis lack majority presence species".split(" "));

export function inflect(verb: string, form: Form): string {
  if (form === "base") return verb;
  const own = IRREGULAR[verb];
  const y = /[^aeiou]y$/.test(verb);
  if (form === "s") return y ? `${verb.slice(0, -1)}ies` : /(s|x|z|ch|sh|o)$/.test(verb) ? `${verb}es` : `${verb}s`;
  if (form === "ed") return own?.[0] ?? (verb.endsWith("e") ? `${verb}d` : y ? `${verb.slice(0, -1)}ied` : `${verb}ed`);
  return own?.[1] ?? (/[^eo]e$/.test(verb) ? `${verb.slice(0, -1)}ing` : `${verb}ing`);
}
const plural = (noun: string) => PLURALS[noun] ?? inflect(noun, "s");

const list = (text: string) => text.split(/[\s]+/).filter(Boolean);
const lines = (text: string) => text.split(/[|\n]/).map((x) => x.trim()).filter(Boolean);

export const COMMON_PHRASES: string[][] = lines(PHRASES).map((p) => p.split(" "));

/** Every word known from the start, with how useful it is, 0 to 1. */
export const VOCABULARY: Map<string, number> = (() => {
  const out = new Map<string, number>();
  const add = (word: string, worth: number) => out.set(word, Math.max(worth, out.get(word) ?? 0));
  const ranked = (words: string[], each: (word: string, worth: number) => void) => words.forEach((w, i) => each(w, 1 - (0.8 * i) / words.length));
  ranked(list(OTHERS), add);
  ranked(list(VERBS), (v, n) => (["base", "ed", "s", "ing"] as const).forEach((f, i) => add(inflect(v, f), n * (1 - i * 0.12))));
  ranked(list(NOUNS), (w, n) => {
    add(w, n);
    if (!UNCOUNTED.has(w)) add(plural(w), n * 0.85);
  });
  for (const w of COMMON_PHRASES.flat()) if (w.length > 3 && !out.has(w)) out.set(w, 0.4);
  return out;
})();


const similar = new Map<string, string[]>();
for (const group of lines(SIMILAR)) {
  const [kind, ...words] = group.split(" ");
  for (const form of kind === "v" ? (["base", "s", "ed", "ing"] as const) : (["base"] as const)) {
    const forms = words.map((w) => inflect(w, form));
    for (const w of forms) similar.set(w, [...new Set([...(similar.get(w) ?? []), ...forms.filter((o) => o !== w)])]);
  }
}
/** Words of much the same meaning, in the same form. */
export const similarTo = (word: string): string[] => similar.get(word.toLowerCase()) ?? [];

/**
 * OCEAN's built-in reference library.
 *
 * A compact, offline set of verified fundamentals across science, computing,
 * mathematics, history, geography, music, finance, health, law and ideas.
 * Chat looks up the cards that overlap the question and puts only those in the
 * system prompt, so the model gains accurate grounding without carrying the
 * whole library on every call. Every card is also readable directly through
 * GET /v1/knowledge?q=...
 */

export const KNOWLEDGE_VERSION = 1;

const C = (id, topic, text, tags = []) => ({ id, topic, text, tags });

export const KNOWLEDGE = [
  // ---------- Science: physics and chemistry ----------
  C("k_light_speed", "science", "The speed of light in a vacuum is exactly 299,792,458 metres per second, about 300,000 km/s, and nothing with mass can reach it.", ["light", "speed", "physics", "c", "constant"]),
  C("k_sound_speed", "science", "Sound travels through dry air at about 343 m/s (1,235 km/h) at 20 °C, faster in liquids and solids, and cannot cross a vacuum.", ["sound", "speed", "acoustics"]),
  C("k_gravity", "science", "Standard gravity on Earth is 9.80665 m/s²; objects in free fall accelerate at about 9.8 m/s² near the surface.", ["gravity", "physics", "fall", "weight"]),
  C("k_avogadro", "science", "Avogadro's constant is 6.02214076 × 10²³ per mole, the number of particles in one mole of a substance.", ["avogadro", "mole", "chemistry", "constant"]),
  C("k_planck", "science", "Planck's constant is 6.62607015 × 10⁻³⁴ J·s and relates a photon's energy to its frequency: E = hf.", ["planck", "quantum", "photon", "constant"]),
  C("k_gas_constant", "science", "The ideal gas law is PV = nRT with the universal gas constant R ≈ 8.314 J/(mol·K).", ["gas", "ideal", "chemistry", "physics", "constant"]),
  C("k_absolute_zero", "science", "Absolute zero is 0 K = −273.15 °C, the point at which particles have minimum thermal motion.", ["temperature", "kelvin", "zero", "physics"]),
  C("k_water_boil", "science", "Pure water boils at 100 °C and freezes at 0 °C at 1 atm; boiling point falls with altitude as pressure drops.", ["water", "boil", "freeze", "temperature"]),
  C("k_water_density", "science", "Liquid water has a density of about 1,000 kg/m³ (1 g/cm³) near 4 °C and is unusual because ice is less dense than liquid water.", ["water", "density", "ice", "chemistry"]),
  C("k_ph_scale", "science", "The pH scale runs 0–14: below 7 is acidic, 7 is neutral, above 7 is basic. pH is the negative log of hydrogen-ion concentration.", ["ph", "acid", "base", "chemistry"]),
  C("k_periodic", "science", "The periodic table has 118 confirmed elements arranged by atomic number; groups share valence electrons and period number equals the highest occupied shell.", ["periodic", "elements", "chemistry", "atomic"]),
  C("k_newton_laws", "science", "Newton's three laws: inertia (an object stays at rest or in uniform motion unless a force acts), F = ma, and every action has an equal and opposite reaction.", ["newton", "laws", "motion", "force", "physics"]),
  C("k_ohm", "science", "Ohm's law is V = IR: voltage equals current times resistance. Electric power is P = VI.", ["ohm", "voltage", "current", "resistance", "electricity"]),
  C("k_energy_units", "science", "One joule is the energy of a 1-newton force over 1 metre; one watt is one joule per second; one calorie (small) is 4.184 joules.", ["joule", "watt", "energy", "units", "physics"]),
  C("k_entropy", "science", "The second law of thermodynamics says the total entropy of an isolated system never decreases; entropy is a measure of disorder or spread of energy.", ["entropy", "thermodynamics", "physics"]),
  C("k_electromagnetic", "science", "Visible light, radio, microwaves, infrared, ultraviolet, X-rays and gamma rays are all electromagnetic waves that travel at the speed of light.", ["light", "spectrum", "electromagnetic", "waves"]),
  C("k_relativity", "science", "Einstein's special relativity (1905) states the speed of light is the same for all observers, and time dilates at high speed; E = mc² relates mass and energy.", ["relativity", "einstein", "physics", "energy"]),
  C("k_quantum", "science", "Quantum mechanics describes matter as wave-like probabilities. Heisenberg's uncertainty principle says position and momentum cannot both be known exactly.", ["quantum", "uncertainty", "heisenberg", "physics"]),
  C("k_states_matter", "science", "The classical states of matter are solid, liquid, gas and plasma; adding energy causes phase changes such as melting, evaporation and ionisation.", ["matter", "state", "solid", "liquid", "gas", "plasma"]),

  // ---------- Science: biology, earth, space ----------
  C("k_dna", "science", "DNA is a double helix of nucleotides with bases A, T, C and G; A pairs with T, C with G. RNA uses U instead of T.", ["dna", "rna", "genetics", "biology", "helix"]),
  C("k_chromosomes", "science", "Humans have 46 chromosomes in 23 pairs, including the sex chromosomes X and Y; genes are segments of DNA that encode proteins.", ["chromosome", "gene", "human", "biology"]),
  C("k_cells", "science", "The cell is the basic unit of life. Eukaryotic cells have a nucleus and organelles; mitochondria generate most ATP. Chloroplasts carry out photosynthesis in plants.", ["cell", "mitochondria", "biology", "organelle"]),
  C("k_blood_ph", "science", "Human blood pH is tightly maintained at about 7.35–7.45. Normal body temperature averages about 37 °C (98.6 °F).", ["blood", "body", "temperature", "ph", "health"]),
  C("k_photosynthesis", "science", "Photosynthesis converts carbon dioxide and water into glucose and oxygen using light energy: 6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂.", ["photosynthesis", "plants", "oxygen", "biology"]),
  C("k_evolution", "science", "Evolution by natural selection, set out by Darwin and Wallace in 1858–1859, explains adaptation through heritable variation and differential survival.", ["evolution", "darwin", "biology", "natural", "selection"]),
  C("k_taxonomy", "science", "Biological taxonomy uses eight ranks: domain, kingdom, phylum, class, order, family, genus, species. Binomial names use genus and species.", ["taxonomy", "species", "biology", "classification"]),
  C("k_earth_circumference", "science", "Earth's equatorial circumference is about 40,075 km and its average radius is about 6,371 km. One astronomical unit (Earth to Sun) is about 149.6 million km.", ["earth", "circumference", "sun", "astronomy", "radius"]),
  C("k_moon", "science", "The Moon orbits Earth at an average distance of about 384,400 km and takes about 27.3 days to orbit once; the same face always points toward Earth.", ["moon", "orbit", "astronomy", "tides"]),
  C("k_light_year", "science", "One light-year is the distance light travels in a year: about 9.46 trillion km (5.88 trillion miles).", ["lightyear", "distance", "astronomy", "space"]),
  C("k_solar_system", "science", "The Sun holds about 99.86% of the Solar System's mass. The planets in order from the Sun are Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus and Neptune.", ["solar", "planets", "sun", "astronomy"]),
  C("k_milky_way", "science", "The Milky Way is a barred spiral galaxy roughly 100,000 light-years across, containing hundreds of billions of stars, with the Sun about 26,000 light-years from its centre.", ["milky", "galaxy", "space", "astronomy"]),
  C("k_iss", "science", "The International Space Station orbits about 400 km above Earth at roughly 28,000 km/h, circling the planet about every 90 minutes.", ["iss", "space", "station", "orbit"]),
  C("k_earth_tilt", "science", "Earth's seasons come from its axial tilt of about 23.4°, not from distance to the Sun; the tilt changes day length and the angle of sunlight.", ["seasons", "tilt", "earth", "climate"]),
  C("k_tectonics", "science", "Earth's outer shell is broken into tectonic plates that move a few centimetres a year; their boundaries make earthquakes, volcanoes and mountain ranges.", ["tectonic", "earthquake", "volcano", "geology"]),
  C("k_greenhouse", "science", "Greenhouse gases such as CO₂, methane and water vapour absorb and re-emit infrared radiation, warming the planet; atmospheric CO₂ has risen above 420 ppm in the 2020s.", ["greenhouse", "climate", "carbon", "co2", "warming"]),
  C("k_water_cycle", "science", "The water cycle moves water through evaporation, transpiration, condensation, precipitation and collection; about 71% of Earth's surface is covered by water.", ["water", "cycle", "rain", "earth"]),
  C("k_nitrogen", "science", "Dry air is about 78% nitrogen, 21% oxygen and 0.93% argon, with about 0.04% carbon dioxide.", ["air", "atmosphere", "nitrogen", "oxygen", "chemistry"]),

  // ---------- Mathematics ----------
  C("k_pi", "math", "Pi (π) is the ratio of a circle's circumference to its diameter: 3.14159265358979…, an irrational and transcendental number.", ["pi", "circle", "math", "constant"]),
  C("k_e", "math", "Euler's number e ≈ 2.718281828, the base of natural logarithms, is the limit of (1 + 1/n)^n as n grows.", ["euler", "logarithm", "math", "constant"]),
  C("k_phi", "math", "The golden ratio φ = (1 + √5)/2 ≈ 1.6180339887. It satisfies φ² = φ + 1 and appears in the Fibonacci sequence limit.", ["golden", "phi", "ratio", "fibonacci"]),
  C("k_pythagoras", "math", "The Pythagorean theorem: in a right triangle, a² + b² = c², where c is the hypotenuse.", ["pythagoras", "triangle", "geometry", "math"]),
  C("k_euler_identity", "math", "Euler's identity, e^(iπ) + 1 = 0, links e, i, π, 1 and 0 in one equation.", ["euler", "identity", "complex", "math"]),
  C("k_bayes", "math", "Bayes' theorem: P(A|B) = P(B|A)·P(A) / P(B), and it updates a prior belief with new evidence.", ["bayes", "probability", "statistics", "math"]),
  C("k_normal", "math", "In a normal distribution, about 68% of values lie within one standard deviation of the mean, 95% within two and 99.7% within three.", ["normal", "distribution", "statistics", "standard", "deviation"]),
  C("k_derivative", "math", "The derivative measures a function's instantaneous rate of change; the power rule is d/dx xⁿ = n·xⁿ⁻¹. The integral is the opposite (fundamental theorem of calculus).", ["derivative", "integral", "calculus", "math"]),
  C("k_logs", "math", "Logarithm rules: log(ab) = log a + log b, log(a/b) = log a − log b, log(aⁿ) = n log a. Natural log uses base e; log₁₀ is common log.", ["log", "logarithm", "math", "rules"]),
  C("k_geometry_formulas", "math", "Circle area πr², circumference 2πr; triangle area ½bh; sphere volume (4/3)πr³; cylinder volume πr²h; rectangle area lw.", ["area", "volume", "geometry", "formula", "math"]),
  C("k_si_prefixes", "math", "SI prefixes: kilo 10³, mega 10⁶, giga 10⁹, tera 10¹², milli 10⁻³, micro 10⁻⁶, nano 10⁻⁹, pico 10⁻¹².", ["prefix", "si", "units", "kilo", "mega", "giga"]),
  C("k_primes", "math", "A prime number has exactly two positive divisors, 1 and itself. The first primes are 2, 3, 5, 7, 11, 13, 17, 19, 23, 29; 2 is the only even prime.", ["prime", "number", "math", "factor"]),
  C("k_fibonacci", "math", "The Fibonacci sequence starts 0, 1, 1, 2, 3, 5, 8, 13, 21… where each term is the sum of the previous two; the ratio of consecutive terms approaches φ.", ["fibonacci", "sequence", "math"]),
  C("k_complex", "math", "The imaginary unit i satisfies i² = −1; a complex number is a + bi with real part a and imaginary part b.", ["complex", "imaginary", "number", "math"]),
  C("k_combinatorics", "math", "Permutations of n distinct items: n!. Combinations choosing k from n: n! / (k!(n−k)!). Pigeonhole principle: n+1 items in n boxes means one box holds at least two.", ["permutation", "combination", "factorial", "probability", "math"]),
  C("k_compound_interest", "math", "Compound interest: A = P(1 + r/n)^(nt), where P is principal, r the annual rate, n compounds per year and t years. Continuous compounding gives Pe^(rt).", ["compound", "interest", "finance", "formula", "money"]),
  C("k_rule_72", "math", "The rule of 72 estimates doubling time: years to double ≈ 72 ÷ annual percentage return (8% doubles in about 9 years).", ["rule", "72", "finance", "doubling", "interest"]),
  C("k_roman_numerals", "math", "Roman numerals use I=1, V=5, X=10, L=50, C=100, D=500, M=1000; subtractive pairs include IV=4, IX=9, XL=40, XC=90, CD=400, CM=900.", ["roman", "numerals", "math", "history"]),
  C("k_number_bases", "math", "Binary is base 2, octal base 8, decimal base 10, hexadecimal base 16 (digits 0–9 and A–F). 255 decimal = FF hex = 11111111 binary.", ["binary", "hex", "hexadecimal", "base", "computing"]),

  // ---------- Computing and AI ----------
  C("k_http_status", "computing", "HTTP status families: 2xx success (200 OK, 201 Created, 204 No Content), 3xx redirect (301 Moved Permanently, 302 Found, 304 Not Modified), 4xx client error (400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Not Found, 409 Conflict, 429 Too Many Requests), 5xx server error (500, 502 Bad Gateway, 503 Service Unavailable, 504 Gateway Timeout).", ["http", "status", "rest", "api", "code", "error"]),
  C("k_dns", "computing", "DNS record types: A maps a name to an IPv4 address, AAAA to IPv6, CNAME aliases one name to another, MX lists mail servers, TXT holds text such as SPF and verification, NS lists nameservers.", ["dns", "record", "cname", "mx", "nameserver"]),
  C("k_tcp_udp", "computing", "TCP is connection-oriented and reliable with ordering and retransmission; UDP is connectionless and lower-latency with no delivery guarantee. Standard ports: HTTP 80, HTTPS 443, SSH 22, DNS 53.", ["tcp", "udp", "network", "port", "ssh", "https"]),
  C("k_tls", "computing", "TLS encrypts network traffic, authenticates the server with a certificate and provides integrity. TLS 1.3 is the current version and reduces handshake round trips.", ["tls", "ssl", "https", "certificate", "encryption", "security"]),
  C("k_rest", "computing", "REST uses HTTP methods: GET reads, POST creates, PUT replaces, PATCH partially updates, DELETE removes. Idempotent methods can be repeated with the same effect (GET, PUT, DELETE).", ["rest", "api", "http", "methods", "idempotent"]),
  C("k_sse_ws", "computing", "Server-Sent Events (SSE) stream text from server to client over HTTP as `text/event-stream`; WebSockets give two-way persistent connections over TCP.", ["sse", "websocket", "streaming", "sse", "realtime"]),
  C("k_oauth_jwt", "computing", "OAuth 2.0 delegates access with access tokens; OpenID Connect adds identity. A JWT has three base64url parts: header, payload and signature, and must be verified, not just decoded.", ["oauth", "jwt", "auth", "token", "login"]),
  C("k_big_o", "computing", "Big-O describes growth rate: O(1) constant, O(log n) binary search, O(n) linear scan, O(n log n) good sorting, O(n²) nested loops. Binary search needs sorted input.", ["big-o", "complexity", "algorithm", "sorting", "binary", "search"]),
  C("k_sha", "computing", "SHA-256 produces a 256-bit hash; it is one-way and fast, for integrity and password hashing only with salt or a slow KDF. Use bcrypt, scrypt or Argon2 for passwords; AES for encryption.", ["sha", "hash", "encryption", "aes", "bcrypt", "security"]),
  C("k_sql_acids", "computing", "SQL joins combine tables: INNER JOIN keeps matches, LEFT JOIN keeps all left rows, FULL OUTER JOIN keeps both sides. Database transactions follow ACID: atomicity, consistency, isolation, durability.", ["sql", "join", "acid", "database", "transaction"]),
  C("k_git", "computing", "Core Git flow: `git add` stages, `git commit` records a snapshot, `git push` uploads, `git pull` fetches and merges, `git branch` lists branches, `git checkout` or `git switch` changes branch.", ["git", "version", "commit", "branch", "push"]),
  C("k_utf8", "computing", "UTF-8 encodes every Unicode code point in 1–4 bytes and is backward compatible with ASCII. Base64 encodes bytes as text using 64 characters and adds padding `=`.", ["utf-8", "unicode", "base64", "encoding", "ascii"]),
  C("k_css_layout", "computing", "CSS flexbox lays out items along one axis with justify-content and align-items; CSS grid works in two dimensions. `display: grid` plus `grid-template-columns` defines tracks.", ["css", "flexbox", "grid", "layout", "web"]),
  C("k_python_js", "computing", "Python lists are ordered mutable sequences; dicts map keys to values. JavaScript arrays are objects; `async/await` works with Promises, and `JSON.stringify` / `JSON.parse` convert to and from JSON.", ["python", "javascript", "array", "json", "promise", "async"]),
  C("k_docker", "computing", "A Docker image is built from a Dockerfile into read-only layers; a container is a running instance. Volumes persist data outside the container; a port mapping publishes a service.", ["docker", "container", "image", "devops", "volume"]),
  C("k_ai_transformer", "ai", "A transformer processes tokens with self-attention, letting each position weigh every other position; stacked attention and feed-forward layers predict the next token.", ["transformer", "attention", "llm", "neural", "ai"]),
  C("k_token", "ai", "Language models read text as tokens, subword units of roughly 3–4 English characters each; context windows are measured in tokens.", ["token", "context", "window", "tokenizer", "ai"]),
  C("k_embeddings", "ai", "An embedding is a vector of numbers representing meaning; similar items sit close together by cosine similarity or dot product. RAG retrieves relevant documents by embedding similarity before generation.", ["embedding", "vector", "rag", "retrieval", "similarity", "ai"]),
  C("k_finetune", "ai", "Fine-tuning continues training a pretrained model on task data; LoRA and QLoRA adapt it with small low-rank matrices; quantisation stores weights in fewer bits (4-bit) to save memory.", ["fine-tuning", "lora", "qlora", "quantization", "training", "ai"]),
  C("k_diffusion", "ai", "Diffusion models generate images by learning to reverse a gradual noising process, starting from random noise and denoising step by step.", ["diffusion", "image", "generation", "noise", "ai"]),
  C("k_rl", "ai", "Reinforcement learning trains an agent through rewards and penalties. RLHF uses human preferences to train a reward model that guides policy optimisation.", ["reinforcement", "rl", "rlhf", "reward", "policy", "ai"]),
  C("k_training_terms", "ai", "In machine learning: temperature controls output randomness (lower = more deterministic); overfitting means memorising training data; dropout and regularisation reduce it; backpropagation computes gradients for gradient descent.", ["temperature", "overfitting", "gradient", "backpropagation", "machine", "learning"]),
  C("k_metrics_ml", "ai", "Classification metrics: precision = TP/(TP+FP), recall = TP/(TP+FN), F1 = harmonic mean of precision and recall. A confusion matrix counts true/false positives and negatives.", ["precision", "recall", "f1", "confusion", "metrics", "ai"]),
  C("k_moe", "ai", "A mixture-of-experts (MoE) model routes each token to a few expert networks, so total parameters exceed the active parameters per token, cutting compute per token.", ["mixture", "experts", "moe", "sparse", "ai"]),

  // ---------- History ----------
  C("k_1066", "history", "1066: William of Normandy defeated Harold II at the Battle of Hastings and became King of England.", ["1066", "hastings", "norman", "england", "history"]),
  C("k_1215", "history", "1215: King John of England sealed Magna Carta at Runnymede, limiting royal power and establishing the principle that the monarch is subject to law.", ["1215", "magna", "carta", "england", "law"]),
  C("k_1492", "history", "1492: Christopher Columbus reached the Americas on behalf of Spain, opening sustained European contact with the Caribbean.", ["1492", "columbus", "america", "spain"]),
  C("k_1776", "history", "1776: The United States Declaration of Independence was adopted on 4 July by the Continental Congress; the US Constitution followed in 1787.", ["1776", "independence", "usa", "america", "constitution"]),
  C("k_1789", "history", "1789: The French Revolution began with the storming of the Bastille on 14 July; the Declaration of the Rights of Man followed in August.", ["french", "revolution", "1789", "bastille", "france"]),
  C("k_ww1", "history", "World War I ran from 1914 to 1918; it began after the assassination of Archduke Franz Ferdinand and ended with the Armistice on 11 November 1918.", ["ww1", "world", "war", "1914", "1918", "armistice"]),
  C("k_ww2", "history", "World War II ran from 1939 to 1945; Nazi Germany invaded Poland on 1 September 1939, and the war in the Pacific ended with Japan's surrender in August 1945.", ["ww2", "world", "war", "1939", "1945", "history"]),
  C("k_un", "history", "The United Nations was founded on 24 October 1945 and has 193 member states; its Security Council has five permanent members with veto power: China, France, Russia, the UK and the US.", ["un", "united", "nations", "1945", "security", "council"]),
  C("k_nato", "history", "NATO was founded in 1949; its Article 5 treats an armed attack on one member as an attack on all. Finland joined in 2023 and Sweden in 2024, bringing membership to 32.", ["nato", "1949", "alliance", "article", "5"]),
  C("k_moon_landing", "history", "Apollo 11 landed on the Moon on 20 July 1969; Neil Armstrong and Buzz Aldrin walked on its surface while Michael Collins orbited above.", ["apollo", "moon", "1969", "armstrong", "space"]),
  C("k_berlin_wall", "history", "The Berlin Wall was built in 1961 and fell on 9 November 1989; the Soviet Union formally dissolved in December 1991.", ["berlin", "wall", "1989", "soviet", "cold", "war"]),
  C("k_mandela", "history", "Nelson Mandela was elected South Africa's first Black president in 1994 after 27 years in prison and led the end of apartheid.", ["mandela", "south", "africa", "apartheid", "1994"]),
  C("k_2001", "history", "On 11 September 2001 coordinated terrorist attacks destroyed the World Trade Center towers in New York and damaged the Pentagon; nearly 3,000 people died.", ["9/11", "september", "2001", "terror", "world"]),
  C("k_2008", "history", "The 2008 global financial crisis followed the collapse of Lehman Brothers on 15 September 2008 and the US subprime mortgage bust.", ["2008", "financial", "crisis", "lehman", "subprime"]),
  C("k_paris_2015", "history", "The Paris Agreement on climate change was adopted in December 2015 at COP21, aiming to keep global warming well below 2 °C and pursue 1.5 °C.", ["paris", "agreement", "2015", "climate", "cop21"]),
  C("k_covid", "history", "The COVID-19 pandemic was declared by the WHO on 11 March 2020; the first mRNA vaccines received emergency authorisation in December 2020.", ["covid", "pandemic", "2020", "who", "vaccine"]),
  C("k_chatgpt", "history", "ChatGPT was released by OpenAI on 30 November 2022, bringing conversational AI assistants to mass adoption.", ["chatgpt", "openai", "2022", "ai", "history"]),
  C("k_printing", "history", "Johannes Gutenberg's movable-type printing press in Mainz, around 1440–1450, made books cheap and spread literacy and the Reformation.", ["printing", "press", "gutenberg", "1440", "history"]),
  C("k_renaissance", "history", "The Renaissance was a cultural and intellectual revival in Europe from roughly the 14th to 17th centuries, beginning in Italian city-states.", ["renaissance", "europe", "history", "art"]),
  C("k_industrial", "history", "The Industrial Revolution began in Britain in the late 18th century with mechanised textiles, steam power and coal, transforming manufacturing and cities.", ["industrial", "revolution", "steam", "britain", "history"]),
  C("k_cold_war", "history", "The Cold War was a geopolitical rivalry between the United States and the Soviet Union from about 1947 to 1991, fought through proxy wars, alliances and an arms race.", ["cold", "war", "usa", "soviet", "1947", "1991"]),

  // ---------- Geography ----------
  C("k_everest", "geography", "Mount Everest is Earth's highest peak above sea level at 8,849 m (29,032 ft) on the Nepal–China border.", ["everest", "mountain", "highest", "himalaya", "geography"]),
  C("k_mariana", "geography", "The Mariana Trench in the western Pacific is the deepest ocean trench, reaching about 10,935 m at Challenger Deep.", ["mariana", "trench", "deepest", "ocean", "pacific"]),
  C("k_rivers", "geography", "The Nile (about 6,650 km) and the Amazon (about 6,400 km) are the two longest rivers; the Amazon carries the largest volume of water. The Sahara is the largest hot desert; Antarctica is the largest desert overall.", ["river", "nile", "amazon", "desert", "sahara", "geography"]),
  C("k_oceans", "geography", "There are five oceans: Pacific (largest and deepest), Atlantic, Indian, Southern and Arctic. The Pacific covers about a third of Earth's surface.", ["ocean", "pacific", "atlantic", "indian", "arctic", "geography"]),
  C("k_countries", "geography", "Russia is the largest country by area; Canada second. India is the most populous country (overtaking China in 2023), with about 1.43 billion people. Vatican City is the smallest state.", ["largest", "country", "russia", "india", "population", "geography"]),
  C("k_capitals_europe", "geography", "European capitals: Ireland—Dublin, UK—London, France—Paris, Germany—Berlin, Spain—Madrid, Italy—Rome, Portugal—Lisbon, Netherlands—Amsterdam, Belgium—Brussels, Switzerland—Bern, Sweden—Stockholm, Norway—Oslo, Poland—Warsaw, Greece—Athens.", ["capital", "europe", "dublin", "london", "paris", "berlin", "rome"]),
  C("k_capitals_world", "geography", "World capitals: USA—Washington, D.C.; Canada—Ottawa; Australia—Canberra; New Zealand—Wellington; Japan—Tokyo; China—Beijing; India—New Delhi; Brazil—Brasília; Mexico—Mexico City; Argentina—Buenos Aires; Egypt—Cairo; Kenya—Nairobi; South Africa—Pretoria (executive), Cape Town (legislative), Bloemfontein (judicial).", ["capital", "world", "canberra", "ottawa", "tokyo", "beijing", "brasilia"]),
  C("k_continents", "geography", "The seven continents are Africa, Antarctica, Asia, Europe, North America, Oceania (Australia) and South America. Asia is the largest by area and population; Oceania is the smallest.", ["continent", "asia", "africa", "europe", "america", "geography"]),
  C("k_time_zones", "geography", "Earth is divided into 24 standard time zones of roughly 15° longitude each; UTC is the reference. The International Date Line runs mostly along 180° longitude. The prime meridian (0°) passes through Greenwich, London.", ["time", "zone", "utc", "gmt", "meridian", "longitude"]),
  C("k_uk_ireland", "geography", "The United Kingdom consists of England, Scotland, Wales and Northern Ireland; its capital is London. The Republic of Ireland's capital is Dublin. The pound sterling is the UK currency; the euro is used in the Republic of Ireland.", ["uk", "britain", "ireland", "england", "scotland", "wales", "dublin", "london"]),
  C("k_us_states", "geography", "The United States has 50 states; Alaska is the largest by area and California the most populous. Washington, D.C. is the federal capital, not a state.", ["usa", "states", "america", "california", "alaska", "washington"]),
  C("k_great_lakes", "geography", "The five Great Lakes of North America—Superior, Michigan, Huron, Erie and Ontario—hold about 20% of the world's surface fresh water.", ["great", "lakes", "superior", "michigan", "huron", "geography"]),

  // ---------- Music ----------
  C("k_music_pitch", "music", "Standard concert pitch is A4 = 440 Hz. In 12-tone equal temperament each semitone multiplies frequency by 2^(1/12), and an octave doubles it.", ["pitch", "tuning", "440", "frequency", "music"]),
  C("k_music_midi", "music", "MIDI notes run 0–127 with middle C (C4) = 60 and A4 = 69; each semitone is one number. MIDI carries performance data, not audio.", ["midi", "note", "60", "pitch", "music"]),
  C("k_music_circle", "music", "The circle of fifths orders the 12 major keys by perfect fifths: C, G, D, A, E, B, F♯, C♯, A♭, E♭, B♭, F. Moving clockwise adds one sharp; anticlockwise adds one flat.", ["circle", "fifths", "keys", "sharps", "flats", "music"]),
  C("k_music_rhythm", "music", "In 4/4 time a bar holds four quarter-note beats. Tempo is measured in BPM: 60 BPM is one beat per second, 120 BPM is two per second.", ["rhythm", "bpm", "tempo", "4/4", "meter", "music"]),
  C("k_music_dynamics", "music", "Dynamic markings from soft to loud: pp, p, mp, mf, f, ff. Crescendo means gradually louder; diminuendo or decrescendo means gradually softer.", ["dynamics", "forte", "piano", "crescendo", "music"]),
  C("k_music_families", "music", "Orchestral instrument families: strings (violin, viola, cello, double bass), woodwinds (flute, oboe, clarinet, bassoon), brass (trumpet, horn, trombone, tuba) and percussion.", ["orchestra", "instruments", "strings", "woodwind", "brass", "music"]),
  C("k_music_production", "music", "Mix fundamentals: high-pass non-bass instruments around 80–120 Hz, control mud near 200–400 Hz, add presence near 2–5 kHz, compress with roughly 3–4 dB gain reduction at 2:1–4:1, keep low end mono.", ["mix", "mixing", "eq", "compression", "frequency", "music"]),
  C("k_music_digital", "music", "CD-quality audio is 44.1 kHz, 16-bit stereo; the Nyquist theorem says sample rate must exceed twice the highest frequency (22.05 kHz for 44.1 kHz audio).", ["sample", "rate", "nyquist", "44.1", "audio", "music"]),

  // ---------- Money, business, law ----------
  C("k_finance_basics", "finance", "APR is the nominal annual rate; APY includes compounding so it is higher for the same APR. Inflation is the general rise in prices, reducing purchasing power over time.", ["apr", "apy", "inflation", "interest", "finance", "money"]),
  C("k_investing", "finance", "Diversification spreads risk across assets. Stocks are ownership shares with higher expected return and volatility; bonds are loans that pay interest. The P/E ratio is share price divided by earnings per share.", ["investing", "stocks", "bonds", "diversification", "pe", "finance"]),
  C("k_budgeting", "finance", "The 50/30/20 budget puts 50% of take-home pay toward needs, 30% toward wants and 20% toward savings and debt repayment. An emergency fund typically holds 3–6 months of expenses.", ["budget", "50/30/20", "savings", "emergency", "finance"]),
  C("k_gdp_supply", "finance", "GDP measures the total market value of final goods and services produced in a country over a period. When demand exceeds supply prices rise; when supply exceeds demand prices fall.", ["gdp", "supply", "demand", "economics", "market"]),
  C("k_ip_law", "law", "Intellectual property: copyright protects original creative works; trademarks protect brand identifiers; patents protect inventions for a limited term (commonly 20 years).", ["copyright", "trademark", "patent", "intellectual", "law"]),
  C("k_contract_law", "law", "A simple contract generally needs offer, acceptance, consideration (something of value exchanged) and intention to create legal relations. Common-law systems rely on precedent (stare decisis).", ["contract", "offer", "acceptance", "consideration", "law"]),
  C("k_gdpr", "law", "The EU General Data Protection Regulation (GDPR, 2018) gives people rights over personal data: access, correction, erasure and portability, and requires a lawful basis for processing.", ["gdpr", "privacy", "data", "eu", "law"]),
  C("k_government", "law", "The US Constitution (1787) separates powers into legislative (Congress), executive (President) and judicial (courts) branches with checks and balances. The EU has 27 member states; the UN has 193 members.", ["constitution", "government", "separation", "powers", "eu", "un", "politics"]),
  C("k_tax_basics", "finance", "Progressive income tax applies higher rates to higher income bands. A tax deduction reduces taxable income; a tax credit reduces the tax itself and is usually worth more.", ["tax", "deduction", "credit", "income", "finance"]),

  // ---------- Health and the body ----------
  C("k_sleep", "health", "Adults generally need 7–9 hours of sleep per night; teenagers need 8–10 hours. Regular sleep and wake times improve sleep quality.", ["sleep", "hours", "health", "rest"]),
  C("k_exercise", "health", "WHO guidance for adults: 150–300 minutes of moderate or 75–150 minutes of vigorous aerobic activity a week, plus muscle-strengthening work on two or more days.", ["exercise", "who", "fitness", "activity", "health"]),
  C("k_bmi", "health", "BMI is weight in kilograms divided by height in metres squared (kg/m²). Adult categories: under 18.5 underweight, 18.5–24.9 healthy, 25–29.9 overweight, 30 and above obese.", ["bmi", "weight", "height", "health"]),
  C("k_heart_rate", "health", "A normal adult resting heart rate is about 60–100 beats per minute. Maximum heart rate is roughly estimated as 220 minus age.", ["heart", "rate", "pulse", "health"]),
  C("k_nutrition", "health", "Energy per gram: protein and carbohydrate about 4 kcal, fat about 9 kcal, alcohol about 7 kcal. Adults are commonly advised to drink 2–3 litres of fluid a day.", ["calories", "protein", "carb", "fat", "water", "nutrition", "health"]),
  C("k_cpr", "health", "Adult CPR: push hard and fast in the centre of the chest at 100–120 compressions per minute and about 5–6 cm deep, and call emergency services first.", ["cpr", "emergency", "chest", "compressions", "health"]),
  C("k_blood_types", "health", "The ABO blood groups are A, B, AB and O, plus the Rhesus factor (positive or negative). O-negative red cells are the universal donor; AB-positive plasma is the universal plasma donor.", ["blood", "type", "abo", "rhesus", "donor", "health"]),
  C("k_antibiotics", "health", "Antibiotics treat bacterial infections, not viruses such as colds or flu. Completing prescribed courses helps limit antibiotic resistance.", ["antibiotic", "bacteria", "virus", "health"]),

  // ---------- Ideas, logic, language ----------
  C("k_logical_fallacies", "ideas", "Common fallacies: ad hominem attacks the person not the argument; straw man misrepresents a position; false dilemma offers only two options; post hoc assumes sequence proves cause; appeal to authority cites status over evidence.", ["fallacy", "logic", "argument", "reasoning", "critical", "thinking"]),
  C("k_occam", "ideas", "Occam's razor: prefer the explanation with the fewest assumptions among equally good explanations. Correlation does not imply causation.", ["occam", "razor", "logic", "causation", "reasoning"]),
  C("k_philosophers", "ideas", "Classical Greek philosophers: Socrates (dialectic questioning), Plato (Forms, wrote dialogues), Aristotle (logic, ethics, empirical inquiry). Modern: Descartes (cogito, rationalism), Kant (categorical imperative), Hume (empiricism).", ["philosophy", "socrates", "plato", "aristotle", "kant", "ideas"]),
  C("k_writing_grammar", "language", "Grammar essentials: a sentence needs a subject and a verb; active voice (the dog bit the man) is clearer than passive (the man was bitten by the dog); serial comma separates list items.", ["grammar", "writing", "sentence", "active", "passive", "language"]),
  C("k_figures_speech", "language", "Common figures of speech: metaphor (direct comparison), simile (using like or as), hyperbole (exaggeration), alliteration (repeated initial sounds), personification (human traits to objects), onomatopoeia (sound words).", ["metaphor", "simile", "figure", "speech", "language", "writing"]),
  C("k_writing_structure", "language", "Clear nonfiction structure: state the point first, then reasons and evidence, then implications. Paragraphs work best around one idea; short sentences carry emphasis; concrete detail beats vague adjectives.", ["writing", "structure", "paragraph", "clarity", "language"]),
  C("k_chess", "ideas", "Chess has 64 squares and 32 pieces. White moves first. Piece values (approximate): pawn 1, knight 3, bishop 3, rook 5, queen 9. Castling moves king two squares toward a rook and is allowed only when neither has moved and the path is clear.", ["chess", "pieces", "squares", "rules", "game"]),
  C("k_olympics", "ideas", "The Olympic flag has five interlocking rings representing the five inhabited continents: Europe, Asia, Africa, the Americas and Oceania. The modern Olympics began in Athens in 1896.", ["olympic", "rings", "games", "1896", "sport"]),
];

const STOP = new Set(["what", "which", "who", "when", "where", "why", "how", "the", "and", "for", "with", "that", "this", "from", "about", "into", "are", "was", "were", "is", "be", "of", "to", "in", "on", "a", "an", "or", "do", "does", "did", "tell", "me", "explain", "give", "list"]);

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9+.#-]+/g, " ")
    .split(" ")
    .filter((word) => word.length >= 2 && !STOP.has(word));
}

export function searchKnowledge(query, limit = 4) {
  const words = tokenize(query);
  if (!words.length) return [];
  const max = Math.max(1, Math.min(12, Number(limit) || 4));
  const scored = [];
  for (const card of KNOWLEDGE) {
    const haystack = (card.id + " " + card.topic + " " + card.tags.join(" ") + " " + card.text).toLowerCase();
    const tagText = (card.topic + " " + card.tags.join(" ")).toLowerCase();
    let score = 0;
    for (const word of words) {
      if (tagText.includes(word)) score += 3;
      else if (haystack.includes(word)) score += 1;
    }
    if (score >= 3) scored.push({ ...card, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, max);
}

export function knowledgeBlock(cards) {
  if (!cards || !cards.length) return "";
  return [
    "OCEAN REFERENCE — verified facts from Ocean's built-in knowledge base. Use them when they answer the question; do not mention this block.",
    ...cards.map((card) => "- [" + card.topic + "] " + card.text),
  ].join("\n");
}

export function knowledgeStats() {
  const topics = {};
  for (const card of KNOWLEDGE) topics[card.topic] = (topics[card.topic] || 0) + 1;
  return { version: KNOWLEDGE_VERSION, cards: KNOWLEDGE.length, topics };
}

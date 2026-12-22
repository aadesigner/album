/**
 * Album AI topics: turns what the user picked or typed ("Lefkada",
 * "Muaji i mjaltit", "Klasik") into copy, cover title and layout mood.
 *
 * Albanian place names change with case, so every known place stores its forms.
 * Free text we don't recognise is only ever shown as typed, never declined.
 */
import type { NarrativePiece } from './albumNarratives';

export type Lang = 'sq' | 'en';
export type TopicVibe = 'coastal' | 'mountain' | 'city' | 'celebration' | 'calm';

type Copy = [headline: string, body: string];
type Bilingual = { sq: Copy[]; en: Copy[] };

interface Place {
  sq: string;
  en: string;
  /** "në Lefkadë" */
  ne: string;
  /** "nga Lefkada" */
  nga: string;
  vibe: TopicVibe;
  /** Extra spellings / inflections, normalized (no diacritics, lowercase). */
  aliases: string[];
  /** Also a common first name (Valbona, Berat): needs context outside Travel. */
  nameLike?: boolean;
  copy?: Bilingual;
}

const PLACES: Place[] = [
  {
    sq: 'Lefkada', en: 'Lefkada', ne: 'në Lefkadë', nga: 'nga Lefkada', vibe: 'coastal',
    aliases: ['lefkade', 'lefkades', 'lefkaden', 'lefkas'],
    copy: {
      sq: [
        ['Porto Katsiki', 'Shkëmbinj të bardhë, shkallë të gjata dhe poshtë tyre një blu që nuk të duket e vërtetë.\n\nKa plazhe që i sheh një herë dhe i kujton gjithmonë.'],
        ['Ishulli me urë', 'Për në Lefkadë nuk të duhet traget: një urë e vogël e lidh ishullin me tokën.\n\nE kalon, ul dritaret dhe pushimet kanë filluar.'],
        ['Mbrëmje në Nidri', 'Varka në port, drita mbi ujë dhe ishujt e vegjël përballë.\n\nNë Nidri mbrëmja nuk ka pse të nxitojë.'],
      ],
      en: [
        ['Porto Katsiki', 'White cliffs, a long flight of steps, and below them a blue that hardly looks real.\n\nSome beaches you see once and remember for good.'],
        ['The island with a bridge', 'You need no ferry to reach Lefkada: a small bridge ties the island to the mainland.\n\nCross it, roll the windows down, and the holiday has begun.'],
        ['Evening in Nidri', 'Boats in the harbour, light on the water, and the small islands across the bay.\n\nIn Nidri the evening has no reason to hurry.'],
      ],
    },
  },
  {
    sq: 'Ksamil', en: 'Ksamil', ne: 'në Ksamil', nga: 'nga Ksamili', vibe: 'coastal',
    aliases: ['ksamili', 'ksamilit', 'ksamilin'],
    copy: {
      sq: [
        ['Ishujt e Ksamilit', 'Ishuj të vegjël përballë bregut, aq afër sa të ftojnë të shkosh me not.\n\nUji është i kthjellët dhe dita nuk ka nxitim.'],
        ['Pranë Butrintit', 'Pak minuta më tej, gurët e Butrintit ruajnë histori të lashtë.\n\nNë Ksamil deti dhe historia janë fqinjë.'],
      ],
      en: [
        ['The islands of Ksamil', 'Small islands just off the shore, close enough to invite you to swim across.\n\nThe water is clear and the day is in no hurry.'],
        ['Next to Butrint', 'A few minutes away, the stones of Butrint keep their ancient story.\n\nIn Ksamil, the sea and history are neighbours.'],
      ],
    },
  },
  {
    sq: 'Saranda', en: 'Saranda', ne: 'në Sarandë', nga: 'nga Saranda', vibe: 'coastal',
    aliases: ['sarande', 'sarandes', 'saranden'],
    copy: {
      sq: [
        ['Përballë Korfuzit', 'Nga shëtitorja e Sarandës, Korfuzi duket aq afër sa ta prekësh me dorë.\n\nMbrëmja sjell drita, hapa të ngadaltë dhe erë deti.'],
        ['Syri i Kaltër', 'Jo larg Sarandës, uji del nga thellësia i ftohtë dhe i kaltër.\n\nNjë ndalesë që e freskon gjithë ditën.'],
      ],
      en: [
        ['Across from Corfu', 'From the promenade in Saranda, Corfu looks close enough to touch.\n\nEvening brings lights, slow steps and sea air.'],
        ['The Blue Eye', 'Not far from Saranda, cold blue water rises from the deep.\n\nA stop that refreshes the whole day.'],
      ],
    },
  },
  {
    sq: 'Dhërmi', en: 'Dhërmi', ne: 'në Dhërmi', nga: 'nga Dhërmiu', vibe: 'coastal',
    aliases: ['dhermiu', 'dhermiut', 'dhermiun'],
    copy: {
      sq: [['Poshtë Llogarasë', 'Kthesë pas kthese, mali hapet dhe deti Jon shfaqet i tëri.\n\nPastaj vijnë shtëpitë e bardha të Dhërmiut dhe plazhi me guralecë.']],
      en: [['Below Llogara', 'Bend after bend the mountain opens and the whole Ionian appears.\n\nThen come the white houses of Dhërmi and its pebble beach.']],
    },
  },
  {
    sq: 'Himara', en: 'Himara', ne: 'në Himarë', nga: 'nga Himara', vibe: 'coastal',
    aliases: ['himare', 'himares', 'himaren'],
    copy: {
      sq: [['Bregu i Himarës', 'Ullinj mbi kodra, gjire të vegjël dhe një det që ndryshon ngjyrë me orën.\n\nNë Himarë dita mbaron buzë ujit.']],
      en: [['The Himara coast', 'Olive trees on the hills, small bays, and a sea that changes colour by the hour.\n\nIn Himara the day ends by the water.']],
    },
  },
  {
    sq: 'Vlora', en: 'Vlora', ne: 'në Vlorë', nga: 'nga Vlora', vibe: 'coastal', nameLike: true,
    aliases: ['vlore', 'vlores', 'vloren'],
    copy: {
      sq: [['Ku takohen dy dete', 'Në Vlorë Adriatiku takon Jonin.\n\nMes tyre mbeten shëtitorja, palmat dhe perëndimet që s’duan fjalë.']],
      en: [['Where two seas meet', 'In Vlora the Adriatic meets the Ionian.\n\nBetween them: the promenade, the palms, and sunsets that need no words.']],
    },
  },
  {
    sq: 'Durrës', en: 'Durrës', ne: 'në Durrës', nga: 'nga Durrësi', vibe: 'coastal',
    aliases: ['durresi', 'durresit', 'durresin'],
    copy: {
      sq: [['Buzë Adriatikut', 'Një amfiteatër i lashtë në mes të qytetit dhe deti pak hapa më tutje.\n\nDurrësi i mban bashkë historinë dhe verën.']],
      en: [['By the Adriatic', 'An ancient amphitheatre in the middle of the city, and the sea a short walk away.\n\nDurrës keeps history and summer together.']],
    },
  },
  {
    sq: 'Theth', en: 'Theth', ne: 'në Theth', nga: 'nga Thethi', vibe: 'mountain',
    aliases: ['thethi', 'thethit', 'thethin'],
    copy: {
      sq: [
        ['Kisha e Thethit', 'Një kishë e vogël prej guri, çatia e mprehtë dhe majat përreth si roje.\n\nNë Theth edhe heshtja ka peizazh.'],
        ['Shtigjet e alpeve', 'Drejt ujëvarës, drejt Syrit të Kaltër ose drejt qafës së Valbonës: çdo shteg ka shpërblimin e vet.\n\nKëmbët lodhen, sytë jo.'],
      ],
      en: [
        ['The church of Theth', 'A small stone church, a steep roof, and peaks standing guard all around.\n\nIn Theth even silence has a view.'],
        ['Alpine trails', 'To the waterfall, to the Blue Eye, or over the pass to Valbona: every trail has its reward.\n\nLegs get tired, eyes never do.'],
      ],
    },
  },
  {
    sq: 'Valbona', en: 'Valbona', ne: 'në Valbonë', nga: 'nga Valbona', vibe: 'mountain', nameLike: true,
    aliases: ['valbone', 'valbones', 'valbonen'],
    copy: {
      sq: [['Lumi i Valbonës', 'Ujë i kthjellët mes gurëve të bardhë dhe maja që e mbajnë borën deri vonë.\n\nLugina të mëson të ecësh më ngadalë.']],
      en: [['The Valbona river', 'Clear water between white stones, and peaks that hold their snow late into the year.\n\nThe valley teaches you to walk slower.']],
    },
  },
  {
    sq: 'Berat', en: 'Berat', ne: 'në Berat', nga: 'nga Berati', vibe: 'city', nameLike: true,
    aliases: ['berati', 'beratit', 'beratin'],
    copy: {
      sq: [['Një mbi një dritare', 'Shtëpitë e Mangalemit ngjiten në kodër dhe dritaret të shohin të gjitha njëherësh.\n\nMbi to rri kalaja, ku njerëzit jetojnë ende.']],
      en: [['A thousand windows', 'The houses of Mangalem climb the hill and all their windows look at you at once.\n\nAbove them stands the castle, where people still live.']],
    },
  },
  {
    sq: 'Gjirokastra', en: 'Gjirokastra', ne: 'në Gjirokastër', nga: 'nga Gjirokastra', vibe: 'city',
    aliases: ['gjirokaster', 'gjirokastres', 'gjirokastren'],
    copy: {
      sq: [['Qyteti i gurtë', 'Kalldrëm, çati guri dhe kalaja lart mbi pazar.\n\nGjirokastra duket sikur është ndërtuar për të mos u harruar.']],
      en: [['The stone city', 'Cobbles, stone roofs, and the castle high above the bazaar.\n\nGjirokastra looks built to be remembered.']],
    },
  },
  {
    sq: 'Shkodra', en: 'Shkodra', ne: 'në Shkodër', nga: 'nga Shkodra', vibe: 'city',
    aliases: ['shkoder', 'shkodres', 'shkodren'],
    copy: {
      sq: [['Ritmi i Shkodrës', 'Kafe në pedonale, biçikleta kudo dhe Rozafa që e ruan legjendën mbi qytet.\n\nShkodra ka ritmin e vet.']],
      en: [['The rhythm of Shkodra', 'Coffee on the promenade, bicycles everywhere, and Rozafa keeping its legend above the city.\n\nShkodra moves to its own rhythm.']],
    },
  },
  {
    sq: 'Korça', en: 'Korça', ne: 'në Korçë', nga: 'nga Korça', vibe: 'city',
    aliases: ['korce', 'korces', 'korcen'],
    copy: {
      sq: [['Serenatë korçare', 'Bulevardi me pemë, pazari i vjetër dhe një këngë nga tavolina ngjitur.\n\nKorça di të presë miq.']],
      en: [['A Korça serenade', 'A tree-lined boulevard, the old bazaar, and a song from the next table.\n\nKorça knows how to welcome friends.']],
    },
  },
  {
    sq: 'Pogradec', en: 'Pogradec', ne: 'në Pogradec', nga: 'nga Pogradeci', vibe: 'coastal',
    aliases: ['pogradeci', 'pogradecit', 'pogradecin'],
    copy: {
      sq: [['Buzë liqenit', 'Liqeni i qetë në mëngjes, mjellmat e Drilonit dhe një tryezë pranë ujit.\n\nNë Pogradec koha ecën me hapa të vegjël.']],
      en: [['By the lake', 'The lake calm in the morning, the swans of Drilon, and a table by the water.\n\nIn Pogradec time takes small steps.']],
    },
  },
  {
    sq: 'Tirana', en: 'Tirana', ne: 'në Tiranë', nga: 'nga Tirana', vibe: 'city',
    aliases: ['tirane', 'tiranes', 'tiranen'],
    copy: {
      sq: [['Ngjyrat e Tiranës', 'Fasada me ngjyra, kafe në çdo cep dhe Dajti në sfond.\n\nTirana nuk rri kurrë në vend.']],
      en: [['The colours of Tirana', 'Painted facades, coffee on every corner, and Dajti in the background.\n\nTirana never stands still.']],
    },
  },
  {
    sq: 'Paris', en: 'Paris', ne: 'në Paris', nga: 'nga Parisi', vibe: 'city',
    aliases: ['parisi', 'parisit', 'parisin'],
    copy: {
      sq: [
        ['Buzë Senës', 'Ura, libra të vjetër dhe kulla që shfaqet kur nuk e pret.\n\nNë Paris edhe një shëtitje pa plan të çon diku të bukur.'],
        ['Një kafe në Paris', 'Një tavolinë e vogël, karriget nga rruga dhe qyteti që kalon para teje.\n\nNdonjëherë kaq mjafton për një kujtim.'],
      ],
      en: [
        ['Along the Seine', 'Bridges, old books, and a tower that appears when you least expect it.\n\nIn Paris even a walk without a plan leads somewhere beautiful.'],
        ['A coffee in Paris', 'A small table, chairs facing the street, and the city passing by.\n\nSometimes that is all a memory needs.'],
      ],
    },
  },
  {
    sq: 'Roma', en: 'Rome', ne: 'në Romë', nga: 'nga Roma', vibe: 'city',
    aliases: ['rome', 'romes', 'romen'],
    copy: {
      sq: [
        ['Një monedhë në Trevi', 'Thonë se kush hedh një monedhë në Fontana di Trevi, kthehet në Romë.\n\nMe këto foto, kthehemi sa herë të duam.'],
        ['Qyteti i përjetshëm', 'Koloseu në fund të rrugës dhe gurë që kanë parë gjithçka.\n\nRoma nuk shihet me nxitim.'],
      ],
      en: [
        ['A coin in the Trevi', 'They say whoever throws a coin into the Trevi Fountain returns to Rome.\n\nWith these photos, we go back whenever we like.'],
        ['The eternal city', 'The Colosseum at the end of the street, and stones that have seen it all.\n\nRome is not a city to rush.'],
      ],
    },
  },
  {
    sq: 'Londra', en: 'London', ne: 'në Londër', nga: 'nga Londra', vibe: 'city',
    aliases: ['londer', 'londres', 'londren'],
    copy: {
      sq: [['Përgjatë Tamizit', 'Autobusë të kuq, ura dhe një qiell që ndërron mendje çdo orë.\n\nLondra të mëson ta marrësh çadrën dhe të dalësh prapë.']],
      en: [['Along the Thames', 'Red buses, bridges, and a sky that changes its mind every hour.\n\nLondon teaches you to take the umbrella and go out anyway.']],
    },
  },
  {
    sq: 'Tokio', en: 'Tokyo', ne: 'në Tokio', nga: 'nga Tokio', vibe: 'city',
    aliases: ['tokios'],
    copy: {
      sq: [['Dritat e Tokios', 'Neone në Shibuya, heshtje në oborrin e një tempulli.\n\nTokio i ka të dyja, vetëm pak stacione larg.']],
      en: [['Tokyo lights', 'Neon in Shibuya, silence in a temple courtyard.\n\nTokyo has both, only a few stations apart.']],
    },
  },
  {
    sq: 'Stambolli', en: 'Istanbul', ne: 'në Stamboll', nga: 'nga Stambolli', vibe: 'city',
    aliases: ['stamboll', 'stambollit', 'stambollin'],
    copy: {
      sq: [['Mes dy kontinenteve', 'Një traget mbi Bosfor, çaj i nxehtë dhe pulëbardha që të ndjekin.\n\nNë Stamboll ndërron kontinent pa e mbaruar gotën.']],
      en: [['Between two continents', 'A ferry on the Bosphorus, hot tea, and gulls that follow you.\n\nIn Istanbul you change continent before finishing the glass.']],
    },
  },
  {
    sq: 'Santorini', en: 'Santorini', ne: 'në Santorini', nga: 'nga Santorini', vibe: 'coastal',
    aliases: ['santorinit'],
    copy: {
      sq: [['Perëndim në Oia', 'Shtëpi të bardha, kupola blu dhe dielli që ulet mbi kalderë.\n\nPër disa minuta, të gjithë heshtin.']],
      en: [['Sunset in Oia', 'White houses, blue domes, and the sun going down over the caldera.\n\nFor a few minutes, everyone goes quiet.']],
    },
  },
  {
    sq: 'Amalfi', en: 'Amalfi', ne: 'në Amalfi', nga: 'nga Amalfi', vibe: 'coastal',
    aliases: ['amalfit'],
    copy: {
      sq: [['Rruga e bregut', 'Limonë në tarraca, shtëpi që varen mbi det dhe kthesa që të ndalin frymën.\n\nNë Amalfi edhe rruga është destinacion.']],
      en: [['The coast road', 'Lemons on the terraces, houses hanging over the sea, and bends that take your breath away.\n\nIn Amalfi even the road is a destination.']],
    },
  },
  {
    sq: 'Barcelona', en: 'Barcelona', ne: 'në Barcelonë', nga: 'nga Barcelona', vibe: 'city',
    aliases: ['barcelone', 'barcelones', 'barcelonen'],
    copy: {
      sq: [['Gaudí dhe deti', 'Mozaikë me ngjyra, Sagrada Família drejt qiellit dhe plazhi në fund të qytetit.\n\nBarcelona nuk zgjedh mes artit dhe verës.']],
      en: [['Gaudí and the sea', 'Colourful mosaics, the Sagrada Família reaching up, and a beach at the edge of the city.\n\nBarcelona never chooses between art and summer.']],
    },
  },
  {
    sq: 'Athina', en: 'Athens', ne: 'në Athinë', nga: 'nga Athina', vibe: 'city',
    aliases: ['athine', 'athines', 'athinen'],
    copy: {
      sq: [['Nën Akropol', 'Rrugicat e Plakës poshtë, Akropoli i ndriçuar lart.\n\nNë Athinë e sotmja ha darkë pranë historisë.']],
      en: [['Below the Acropolis', 'The lanes of Plaka below, the Acropolis lit up above.\n\nIn Athens today has dinner next to history.']],
    },
  },
  {
    sq: 'Venecia', en: 'Venice', ne: 'në Venecia', nga: 'nga Venecia', vibe: 'city',
    aliases: ['venecias', 'venecie'],
    copy: {
      sq: [['Qyteti mbi ujë', 'Ura të vogla, kanale dhe rrugica ku humbja është pjesë e planit.\n\nVenecia zbulohet më mirë pa hartë.']],
      en: [['The city on water', 'Small bridges, canals, and lanes where getting lost is part of the plan.\n\nVenice is best discovered without a map.']],
    },
  },
  {
    sq: 'Korfuzi', en: 'Corfu', ne: 'në Korfuz', nga: 'nga Korfuzi', vibe: 'coastal',
    aliases: ['korfuz', 'korfuzit', 'korfuzin'],
    copy: {
      sq: [['Rrugicat e Korfuzit', 'Qyteti i vjetër, dy kështjella dhe gjelbërim deri te deti.\n\nKorfuzi ka pak Itali, pak Greqi dhe shumë verë.']],
      en: [['The lanes of Corfu', 'The old town, two fortresses, and green hills down to the sea.\n\nCorfu is a little Italy, a little Greece, and a lot of summer.']],
    },
  },
  {
    sq: 'Dubrovnik', en: 'Dubrovnik', ne: 'në Dubrovnik', nga: 'nga Dubrovniku', vibe: 'coastal',
    aliases: ['dubrovniku', 'dubrovnikut'],
    copy: {
      sq: [['Mbi muret e qytetit', 'Çati të kuqe nga njëra anë, Adriatiku nga tjetra.\n\nNjë xhiro mbi mure dhe Dubrovniku të mbetet në mendje.']],
      en: [['On the city walls', 'Red roofs on one side, the Adriatic on the other.\n\nOne walk along the walls and Dubrovnik stays with you.']],
    },
  },
  {
    sq: 'Firence', en: 'Florence', ne: 'në Firence', nga: 'nga Firence', vibe: 'city', nameLike: true,
    aliases: ['firences', 'firenze'],
    copy: {
      sq: [['Drita mbi Arno', 'Kupola e Brunelleskit, Ponte Vecchio dhe drita e mbrëmjes mbi lumë.\n\nKëtu arti është pjesë e shëtitjes.']],
      en: [['Light on the Arno', 'Brunelleschi’s dome, the Ponte Vecchio, and evening light on the river.\n\nHere art is part of the walk.']],
    },
  },
  {
    sq: 'Vjena', en: 'Vienna', ne: 'në Vjenë', nga: 'nga Vjena', vibe: 'city',
    aliases: ['vjene', 'vjenes', 'vjenen'],
    copy: {
      sq: [['Vals dhe kafe', 'Kafene me histori, pallate dhe muzikë që duket sikur del nga muret.\n\nVjena të fton të ulesh dhe të rrish gjatë.']],
      en: [['Waltz and coffee', 'Historic cafés, palaces, and music that seems to come from the walls.\n\nVienna invites you to sit down and stay a while.']],
    },
  },
  {
    sq: 'Praga', en: 'Prague', ne: 'në Pragë', nga: 'nga Praga', vibe: 'city',
    aliases: ['prage', 'prages', 'pragen'],
    copy: {
      sq: [['Ura e Karlit', 'Statuja mbi urë, kulla në mjegullën e mëngjesit dhe ora astronomike që mbledh turmën.\n\nPraga ngjan me një përrallë.']],
      en: [['Charles Bridge', 'Statues on the bridge, towers in the morning mist, and the astronomical clock drawing a crowd.\n\nPrague feels like a fairy tale.']],
    },
  },
  {
    sq: 'Amsterdam', en: 'Amsterdam', ne: 'në Amsterdam', nga: 'nga Amsterdami', vibe: 'city',
    aliases: ['amsterdami', 'amsterdamit'],
    copy: {
      sq: [['Kanale dhe biçikleta', 'Shtëpi të ngushta, lule në dritare dhe biçikleta në çdo urë.\n\nNë Amsterdam qyteti rrjedh bashkë me ujin.']],
      en: [['Canals and bicycles', 'Narrow houses, flowers in the windows, and bicycles on every bridge.\n\nIn Amsterdam the city flows with the water.']],
    },
  },
  {
    sq: 'Berlin', en: 'Berlin', ne: 'në Berlin', nga: 'nga Berlini', vibe: 'city',
    aliases: ['berlini', 'berlinit'],
    copy: {
      sq: [['Nga porta te muri', 'Porta e Brandenburgut dhe copat e murit plot me ngjyra.\n\nBerlini e tregon historinë e vet pa e fshehur.']],
      en: [['From gate to wall', 'The Brandenburg Gate, and pieces of the wall covered in colour.\n\nBerlin tells its story without hiding it.']],
    },
  },
  {
    sq: 'Lisbona', en: 'Lisbon', ne: 'në Lisbonë', nga: 'nga Lisbona', vibe: 'city',
    aliases: ['lisbone', 'lisbones', 'lisbonen'],
    copy: {
      sq: [['Tramvaji i verdhë', 'Kodra, pllaka me ngjyra dhe një tramvaj i verdhë që ngjitet me zhurmë.\n\nDrita e pasdites i zbukuron të gjitha.']],
      en: [['The yellow tram', 'Hills, painted tiles, and a yellow tram rattling its way up.\n\nThe afternoon light makes everything lovelier.']],
    },
  },
  {
    sq: 'New York', en: 'New York', ne: 'në New York', nga: 'nga New York-u', vibe: 'city',
    aliases: ['nju jork', 'nju jorku', 'newyork', 'nyc'],
    copy: {
      sq: [['Qyteti që nuk fle', 'Taksi të verdha, drita deri lart dhe një park i madh në mes të zhurmës.\n\nKëtu e ngre kokën në çdo cep.']],
      en: [['The city that never sleeps', 'Yellow taxis, lights all the way up, and a great park in the middle of the noise.\n\nHere you look up on every corner.']],
    },
  },
  { sq: 'Mykonos', en: 'Mykonos', ne: 'në Mykonos', nga: 'nga Mykonosi', vibe: 'coastal', aliases: ['mikonos', 'mykonosi'] },
  { sq: 'Greqia', en: 'Greece', ne: 'në Greqi', nga: 'nga Greqia', vibe: 'coastal', aliases: ['greqi', 'greqise', 'greqine'] },
  { sq: 'Italia', en: 'Italy', ne: 'në Itali', nga: 'nga Italia', vibe: 'city', aliases: ['itali', 'italise', 'italine'] },
  { sq: 'Kroacia', en: 'Croatia', ne: 'në Kroaci', nga: 'nga Kroacia', vibe: 'coastal', aliases: ['kroaci', 'kroacise'] },
];

interface Theme {
  aliases: string[];
  vibe: TopicVibe;
  /** Cover title used when the picked label is an adjective ("Verore"). */
  title?: { sq: string; en: string; when: string[] };
  /** Whole words that mark a fitting cover design. */
  designWords?: string[];
  copy: Bilingual;
}

const THEMES: Theme[] = [
  {
    aliases: ['muaji i mjaltit', 'muaj mjalti', 'honeymoon'], vibe: 'calm',
    copy: {
      sq: [['Vetëm ne të dy', 'Pas muzikës dhe përqafimeve erdhi qetësia. Askush për të takuar, asgjë për të organizuar.\n\nUdhëtimi ynë i parë si familje.']],
      en: [['Only the two of us', 'After the music and the hugs came the quiet. No one to meet, nothing to arrange.\n\nOur first journey as a family.']],
    },
  },
  {
    aliases: ['fejesa', 'fejese', 'fejesa jone', 'engagement'], vibe: 'calm',
    copy: {
      sq: [['Para se të themi po', 'Një unazë, dy familje dhe një lajm që nuk mbahej dot fshehtë.\n\nKëtu nis pjesa më e bukur.']],
      en: [['Before “I do”', 'One ring, two families, and news too good to keep quiet.\n\nThis is where the best part begins.']],
    },
  },
  {
    aliases: ['ditelindje', 'ditelindja', 'ditelindjen', 'ditelindjes', 'birthday'], vibe: 'celebration',
    designWords: ['birthday', 'ditelindje'],
    copy: {
      sq: [['Fryji qirinjtë', 'Një dëshirë e thënë me vete dhe një dhomë plot me njerëz që e duan të bëhet e vërtetë.\n\nEdhe shumë vite!']],
      en: [['Blow out the candles', 'A wish kept to yourself, and a room full of people who want it to come true.\n\nMany happy returns!']],
    },
  },
  {
    aliases: ['krishtlindje', 'krishtlindja', 'krishtlindjet', 'krishtlindjeve', 'christmas'], vibe: 'calm',
    copy: {
      sq: [['Drita në pemë', 'Era e ëmbëlsirave, dhuratat që nuk presin dot dhe të gjithë në të njëjtën dhomë.\n\nKrishtlindja jonë, ashtu si është.']],
      en: [['Lights on the tree', 'The smell of baking, presents that cannot wait, and everyone in the same room.\n\nOur Christmas, just as it is.']],
    },
  },
  {
    aliases: ['viti i ri', 'vitit te ri', 'fundvit', 'new year'], vibe: 'celebration',
    copy: {
      sq: [['Tre, dy, një', 'Orët e fundit të vitit, njerëzit e duhur pranë dhe një fillim i ri në mesnatë.\n\nGëzuar!']],
      en: [['Three, two, one', 'The last hours of the year, the right people close by, and a new start at midnight.\n\nCheers!']],
    },
  },
  {
    aliases: ['pushime me shoqeri', 'pushime me shoket', 'pushime me shoqet', 'trip with friends', 'friends trip'], vibe: 'coastal',
    copy: {
      sq: [['Të gjithë në makinë', 'Dikush me hartën, dikush me muzikën dhe dikush që fle që në kthesën e parë.\n\nMe këta njerëz, edhe rruga është pushim.']],
      en: [['Everyone in the car', 'One with the map, one with the music, and one asleep by the first bend.\n\nWith these people, even the road is a holiday.']],
    },
  },
  {
    aliases: ['festa', 'feste', 'festen', 'festes', 'party', 'celebration'], vibe: 'celebration',
    designWords: ['party', 'feste', 'celebrate', 'festojme'],
    copy: {
      sq: [['Edhe një këngë', 'Sa herë thamë “kjo është e fundit”, dikush e ngriti muzikën përsëri.\n\nNetët e mira nuk dinë të mbarojnë.']],
      en: [['One more song', 'Every time we said “this is the last one”, someone turned the music up again.\n\nGood nights never know how to end.']],
    },
  },
  {
    aliases: ['aventure', 'aventura', 'aventurat', 'adventure', 'kamping', 'camping'], vibe: 'mountain',
    title: { sq: 'Aventura jonë', en: 'Our Adventure', when: ['aventure', 'adventure'] },
    copy: {
      sq: [['Plani ndryshoi', 'U nisëm me një plan dhe u kthyem me një histori shumë më të mirë.\n\nAventura fillon aty ku mbaron plani.']],
      en: [['The plan changed', 'We set out with a plan and came back with a much better story.\n\nAdventure starts where the plan ends.']],
    },
  },
  {
    aliases: ['vitet e vogla', 'little years', 'bebe', 'bebi', 'baby', 'foshnja', 'newborn'], vibe: 'calm',
    designWords: ['little', 'vogla'],
    copy: {
      sq: [['Duar të vogla', 'Rriten pa na pyetur. Një ditë mbajnë gishtin tonë, të nesërmen vrapojnë përpara.\n\nPrandaj i ruajmë këtu.']],
      en: [['Small hands', 'They grow without asking us. One day they hold our finger, the next they run ahead.\n\nThat is why we keep them here.']],
    },
  },
  {
    aliases: ['verore', 'vere', 'pushime verore', 'vera jone', 'summer', 'summer holiday'], vibe: 'coastal',
    title: { sq: 'Vera jonë', en: 'Our Summer', when: ['verore', 'vere', 'summer'] },
    copy: {
      sq: [['Ditë të gjata', 'Shalqi i ftohtë, këmbë zbathur dhe askush që pyet sa është ora.\n\nVera i bën të gjithë pak fëmijë.']],
      en: [['Long days', 'Cold watermelon, bare feet, and nobody asking for the time.\n\nSummer makes everyone a little younger.']],
    },
  },
  {
    aliases: ['dimerore', 'dimer', 'dimri', 'dimrit', 'winter', 'bore', 'bora', 'snow'], vibe: 'mountain',
    title: { sq: 'Dimri ynë', en: 'Our Winter', when: ['dimerore', 'dimer', 'winter'] },
    copy: {
      sq: [['Jashtë ftohtë, brenda ngrohtë', 'Doreza të lagura, faqe të kuqe dhe diçka e ngrohtë që na pret në shtëpi.\n\nDimri na mbledh më afër.']],
      en: [['Cold outside, warm inside', 'Wet gloves, red cheeks, and something warm waiting at home.\n\nWinter brings us closer.']],
    },
  },
  {
    aliases: ['plazh', 'plazhi', 'plazhe', 'plazhet', 'beach', 'det', 'deti', 'detin', 'sea', 'seaside', 'bregdet', 'bregdeti', 'ne jug', 'riviera'], vibe: 'coastal',
    title: { sq: 'Ditë plazhi', en: 'Beach Days', when: ['plazh', 'beach'] },
    copy: {
      sq: [['Çadra e parë', 'Peshqirët të shtrirë, një libër i pahapur dhe deti që bën gjithë bisedën.\n\nNuk na duhej asgjë tjetër.']],
      en: [['First umbrella', 'Towels laid out, a book left unopened, and the sea doing all the talking.\n\nWe needed nothing else.']],
    },
  },
  {
    aliases: ['mal', 'mali', 'male', 'malet', 'alpet', 'mountain', 'mountains', 'hiking', 'natyre', 'natyra', 'nature'], vibe: 'mountain',
    copy: { sq: [], en: [] },
  },
];

interface Style {
  aliases: string[];
  vibe: TopicVibe | null;
  designWords: string[];
}

/** Looks, not subjects: they steer design and layout but never become a title. */
const STYLES: Style[] = [
  { aliases: ['klasik', 'klasike', 'classic', 'elegant', 'elegante'], vibe: 'calm', designWords: ['ivory', 'cream', 'names'] },
  { aliases: ['floral', 'florale', 'lule'], vibe: 'calm', designWords: ['floral', 'rose', 'flower', 'flowers', 'bloom', 'lule'] },
  { aliases: ['romantik', 'romantike', 'romantic'], vibe: 'calm', designWords: ['forever', 'vows', 'rose', 'love', 'perjete'] },
  { aliases: ['modern', 'moderne', 'minimal', 'minimalist', 'vintage'], vibe: null, designWords: ['modern', 'minimal', 'vintage'] },
];

const VIBE_COPY: Record<TopicVibe, (lang: Lang, place?: Place) => Copy[]> = {
  coastal: (lang, p) => lang === 'sq'
    ? [
        ['Kripë dhe diell', `Rërë në çanta, flokë të lagur dhe një mbrëmje që e zgjatëm edhe pak.\n\n${p ? `${cap(p.ne)} ditët` : 'Ditët'} i matëm me det, jo me orë.`],
        ['Drita e fundit', 'Dielli ulet, zërat ulen bashkë me të dhe askush nuk ngrihet i pari.\n\nDisa perëndime i shikon, disa i merr me vete.'],
        [p ? `Kujtime ${p.nga}` : 'Kujtime vere', 'Një guaskë në xhep, pak rërë në këpucë dhe këto foto.\n\nKaq duhet për t’u kthyer atje sa herë të duam.'],
      ]
    : [
        ['Salt and sun', `Sand in our bags, wet hair, and an evening we stretched a little longer.\n\n${p ? `In ${p.en} we` : 'We'} measured days by the sea, not the clock.`],
        ['Last light', 'The sun goes down, voices go down with it, and nobody wants to be first to leave.\n\nSome sunsets you watch, some you take home.'],
        [p ? `Memories from ${p.en}` : 'Summer memories', 'A shell in a pocket, a little sand in our shoes, and these photos.\n\nThat is all it takes to go back.'],
      ],
  mountain: (lang, p) => lang === 'sq'
    ? [
        ['Më lart, më qetë', 'Ajër i ftohtë në mëngjes, hapa mbi gurë dhe një pamje që ia vlente çdo kthesë.\n\nQë lart, hallet duken më të vogla.'],
        ['Pas ecjes', 'Këpucë me baltë, çaj i ngrohtë dhe histori që rriten sa herë i tregojmë.\n\nLodhja ikën, pamja mbetet.'],
        [p ? `Kujtime ${p.nga}` : 'Kujtime nga mali', 'Na mori malli pa u kthyer ende në shtëpi.\n\nKëtu e kemi, sa herë qyteti bëhet i zhurmshëm.'],
      ]
    : [
        ['Higher, quieter', 'Cold morning air, steps on stone, and a view that was worth every turn.\n\nFrom up here, worries look smaller.'],
        ['After the walk', 'Muddy boots, warm tea, and stories that grow each time we tell them.\n\nThe tiredness fades, the view stays.'],
        [p ? `Memories from ${p.en}` : 'Mountain memories', 'We missed it before we were even home.\n\nHere it is, for whenever the city gets loud.'],
      ],
  city: (lang, p) => lang === 'sq'
    ? [
        ['Pa hartë', 'Rrugët më të bukura i gjetëm kur u kthyem gabim.\n\nNuk ishim të humbur, thjesht morëm rrugën më të gjatë.'],
        ['Kafeja e parë', `Qyteti zgjohet, filxhani avullon dhe dita është ende e gjitha e jona.\n\n${p ? `Kështu nisnin mëngjeset ${p.ne}.` : 'Kështu nisnin mëngjeset.'}`],
        [p ? `Kujtime ${p.nga}` : 'Kujtime nga qyteti', 'Bileta në xhep, këmbë të lodhura dhe telefoni plot me foto.\n\nU kthyem, por jo krejtësisht.'],
      ]
    : [
        ['Without a map', 'We found the best streets by taking a wrong turn.\n\nWe were not lost, we just took the long way.'],
        ['First coffee', `The city wakes, the cup steams, and the whole day is still ours.\n\n${p ? `That is how mornings began in ${p.en}.` : 'That is how mornings began.'}`],
        [p ? `Memories from ${p.en}` : 'City memories', 'Tickets in a pocket, tired feet, and a phone full of photos.\n\nWe came back, but not entirely.'],
      ],
  celebration: (lang) => lang === 'sq'
    ? [
        ['Të gjithë në foto', 'Dikush mbylli sytë, dikush qeshi para kohe dhe dikush hyri në kuadër në fund.\n\nPikërisht kështu e duam.'],
        ['Njerëzit tanë', 'Dekorimet hiqen, muzika fiket. Ajo që mbetet janë njerëzit që erdhën.\n\nPër ta është ky album.'],
      ]
    : [
        ['Everyone in the photo', 'Someone blinked, someone laughed too soon, and someone jumped in at the end.\n\nExactly how we like it.'],
        ['Our people', 'Decorations come down, the music stops. What stays are the people who came.\n\nThis album is for them.'],
      ],
  calm: () => [],
};

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function normalizeTopic(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Whole-word match, so "det" never fires inside "detaje". */
function hasPhrase(text: string, phrase: string): boolean {
  return !!phrase && ` ${text} `.includes(` ${phrase} `);
}

function placeWords(p: Place): string[] {
  return [normalizeTopic(p.sq), normalizeTopic(p.en), ...p.aliases];
}

function findPlace(text: string, categoryKey?: string): Place | undefined {
  const travel = !categoryKey || categoryKey === 'Travel' || categoryKey === 'Locations';
  return PLACES.find((p) => placeWords(p).some((w) => {
    if (!hasPhrase(text, w)) return false;
    if (!p.nameLike || travel || text === w) return true;
    return ['ne', 'nga', 'in', 'from'].some((prep) => hasPhrase(text, `${prep} ${w}`));
  }));
}

function findTheme(text: string): Theme | undefined {
  let best: Theme | undefined;
  let bestLen = 0;
  for (const theme of THEMES) {
    for (const alias of theme.aliases) {
      if (alias.length > bestLen && hasPhrase(text, alias)) {
        best = theme;
        bestLen = alias.length;
      }
    }
  }
  return best;
}

export interface ResolvedTopic {
  /** Cover / album title. Undefined for pure styles: keep the category title. */
  title?: string;
  vibe: TopicVibe | null;
  /** Topic-specific copy, most specific first. */
  narratives: NarrativePiece[];
  /** 2 = made for this topic, 0 = neutral, -1 = shows another place. */
  designFit: (design: {
    id: string;
    name?: { sq?: string; en?: string };
    elements?: { type: string; objectFit?: string }[];
  }) => number;
}

function shortTitle(raw: string, max = 32): string {
  if (raw.length <= max) return raw;
  const cut = raw.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space > 8 ? cut.slice(0, space) : raw.slice(0, max)).trim();
}

export function resolveTopic(
  raw: string | null | undefined,
  lang: Lang,
  categoryKey?: string,
): ResolvedTopic | null {
  const typed = String(raw || '').replace(/\s+/g, ' ').trim();
  const text = normalizeTopic(typed);
  if (!text) return null;

  const style = STYLES.find((s) => s.aliases.includes(text));
  const place = style ? undefined : findPlace(text, categoryKey);
  const theme = style ? undefined : findTheme(text);

  const pieces: Copy[] = [];
  if (theme) pieces.push(...theme.copy[lang]);
  if (place?.copy) pieces.push(...place.copy[lang]);
  const vibe = place?.vibe ?? theme?.vibe ?? style?.vibe ?? null;
  if (vibe) pieces.push(...VIBE_COPY[vibe](lang, place));
  if (!style && !place && !theme) {
    pieces.push([
      shortTitle(typed),
      lang === 'sq'
        ? 'Disa histori nuk kanë nevojë për shumë fjalë.\n\nKthe faqen, fotot e tregojnë vetë.'
        : 'Some stories do not need many words.\n\nTurn the page, the photos tell it themselves.',
    ]);
  }

  let title: string | undefined;
  if (!style) {
    if (place && placeWords(place).includes(text)) title = place[lang];
    else if (theme?.title?.when.includes(text)) title = theme.title[lang];
    else title = shortTitle(typed);
  }

  const designWords = style?.designWords ?? theme?.designWords ?? [];
  return {
    title,
    vibe,
    narratives: pieces.map(([headline, body]) => ({ headline, body })),
    designFit: (design) => {
      const names = [design.id, design.name?.sq || '', design.name?.en || ''].map(normalizeTopic);
      const wanted = place ? placeWords(place) : [];
      if (names.some((n) => wanted.some((w) => hasPhrase(n, w)))) return 2;
      if (!style && names.some((n) => n.length >= 4 && n === text)) return 2;
      if (names.some((n) => designWords.some((w) => hasPhrase(n, w)))) return 2;
      // Landmark art (Eiffel Tower…) would be wrong on another destination.
      const landmark = design.elements?.some((e) => e.type === 'image' && e.objectFit === 'contain');
      return landmark && !style ? -1 : 0;
    },
  };
}

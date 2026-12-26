import { JOURNALS, type ListedJournal } from './journals.ts';

export const IMPACT_YEAR = 2025;

/**
 * The impact factor of each journal by its ISSN: the citations in IMPACT_YEAR to what it published in the two years
 * before, for each of its articles and reviews of those years. Clarivate sells the official numbers, so these are worked
 * out from OpenAlex's works of 2026-10-14 (openalex.org, CC0). An article has ten references or more, since news,
 * comments and meeting abstracts are listed as articles too. OpenAlex lists hardly any for CCS Chemistry, where every
 * article counts. For nine journals whose official number is public, these are 3 to 13 percent higher.
 */
const IMPACT: Record<string, number> = {
  '2058-8437': 74.1, // Nature Reviews Materials
  '1520-6890': 71.0, // Chemical Reviews
  '2058-7546': 67.6, // Nature Energy
  '1476-4687': 54.8, // Nature
  '1460-4744': 52.9, // Chemical Society Reviews
  '1539-0756': 52.4, // Reviews of Modern Physics
  '2520-1158': 46.8, // Nature Catalysis
  '2397-3358': 46.4, // Nature Reviews Chemistry
  '0092-8674': 45.3, // Cell
  '1095-9203': 43.1, // Science
  '1546-1696': 41.4, // Nature Biotechnology
  '1748-3395': 37.1, // Nature Nanotechnology
  '0079-6700': 35.4, // Progress in Polymer Science
  '2542-4351': 33.1, // Joule
  '1754-5706': 33.0, // Energy & Environmental Science
  '2522-5839': 32.5, // Nature Machine Intelligence
  '1476-4660': 31.9, // Nature Materials
  '2398-9629': 31.4, // Nature Sustainability
  '1548-7105': 29.5, // Nature Methods
  '1521-4095': 28.7, // Advanced Materials
  '0010-8545': 26.9, // Coordination Chemistry Reviews
  '0001-8686': 26.2, // Advances in Colloid and Interface Science
  '1614-6840': 24.7, // Advanced Energy Materials
  '2948-1198': 24.5, // Nature Chemical Engineering
  '1755-4349': 22.7, // Nature Chemistry
  '2731-0582': 20.8, // Nature Synthesis
  '2041-1723': 19.9, // Nature Communications
  '0926-3373': 19.7, // Applied Catalysis B: Environment and Energy
  '2380-8195': 19.4, // ACS Energy Letters
  '1520-4898': 19.2, // Accounts of Chemical Research
  '1616-3028': 19.0, // Advanced Functional Materials
  '2662-8457': 19.0, // Nature Computational Science
  '1936-086X': 18.3, // ACS Nano
  '1520-5126': 18.2, // Journal of the American Chemical Society
  '1362-4962': 18.2, // Nucleic Acids Research
  '1521-3773': 17.1, // Angewandte Chemie International Edition
  '1745-2481': 16.3, // Nature Physics
  '2451-9294': 16.2, // Chem
  '2160-3308': 15.5, // Physical Review X
  '2375-2548': 15.3, // Science Advances
  '1097-2765': 15.0, // Molecular Cell
  '1552-4469': 14.9, // Nature Chemical Biology
  '2155-5435': 14.7, // ACS Catalysis
  '2057-3960': 14.2, // npj Computational Materials
  '2198-3844': 13.7, // Advanced Science
  '0168-3659': 13.4, // Journal of Controlled Release
  '1520-5851': 13.3, // Environmental Science & Technology
  '1385-8947': 12.7, // Chemical Engineering Journal
  '2590-2385': 12.7, // Matter
  '1460-4752': 12.7, // Natural Product Reports
  '2374-7951': 12.4, // ACS Central Science
  '2051-6355': 12.0, // Materials Horizons
  '2379-3694': 11.7, // ACS Sensors
  '1463-9270': 11.6, // Green Chemistry
  '1759-0884': 11.5, // WIREs Computational Molecular Science
  '1613-6829': 11.3, // Small
  '1545-9985': 10.6, // Nature Structural & Molecular Biology
  '2694-2488': 10.5, // ACS Engineering Au
  '0021-9797': 10.3, // Journal of Colloid and Interface Science
  '1091-6490': 10.2, // Proceedings of the National Academy of Sciences
  '2662-4443': 10.1, // Communications Materials
  '1079-7114': 9.9, // Physical Review Letters
  '2050-7496': 9.8, // Journal of Materials Chemistry A
  '1758-2946': 9.6, // Journal of Cheminformatics
  '1530-6992': 9.5, // Nano Letters
  '2691-3704': 9.3, // JACS Au
  '2639-4979': 9.1, // ACS Materials Letters
  '2096-5745': 8.9, // CCS Chemistry
  '2041-6539': 8.9, // Chemical Science
  '2771-9316': 8.5, // Precision Chemistry
  '2328-8930': 8.3, // Environmental Science & Technology Letters
  '1944-8252': 8.2, // ACS Applied Materials & Interfaces
  '2168-0485': 8.2, // ACS Sustainable Chemistry & Engineering
  '1359-0294': 8.0, // Current Opinion in Colloid & Interface Science
  '1520-4804': 7.9, // Journal of Medicinal Chemistry
  '2635-098X': 7.8, // Digital Discovery
  '2589-5974': 7.7, // Trends in Chemistry
  '2694-2453': 7.6, // ACS Polymers Au
  '1520-6882': 7.6, // Analytical Chemistry
  '2694-2496': 7.4, // ACS Nanoscience Au
  '1520-5002': 7.4, // Chemistry of Materials
  '2399-3669': 7.4, // Communications Chemistry
  '1549-960X': 7.4, // Journal of Chemical Information and Modeling
  '1473-0189': 7.1, // Lab on a Chip
  '2055-6764': 7.0, // Nanoscale Horizons
  '2666-3864': 6.8, // Cell Reports Physical Science
  '2046-2069': 6.8, // RSC Advances
  '2050-7518': 6.7, // Journal of Materials Chemistry B
  '1469-896X': 6.7, // Protein Science
  '1520-5029': 6.6, // Energy & Fuels
  '2052-1553': 6.5, // Inorganic Chemistry Frontiers
  '1549-9626': 6.4, // Journal of Chemical Theory and Computation
  '1526-4602': 6.3, // Biomacromolecules
  '2050-084X': 6.3, // eLife
  '0021-9517': 6.2, // Journal of Catalysis
  '2768-5608': 6.2, // PRX Energy
  '2574-0970': 6.1, // ACS Applied Nano Materials
  '1864-564X': 6.0, // ChemSusChem
  '1520-5835': 6.0, // Macromolecules
  '2667-1093': 5.8, // Chem Catalysis
  '2470-1343': 5.7, // ACS Omega
  '0098-1354': 5.7, // Computers & Chemical Engineering
  '2045-2322': 5.7, // Scientific Reports
  '2637-6105': 5.6, // ACS Applied Polymer Materials
  '2040-3372': 5.6, // Nanoscale
  '2752-6542': 5.6, // PNAS Nexus
  '2694-2445': 5.4, // ACS Physical Chemistry Au
  '0009-2509': 5.4, // Chemical Engineering Science
  '0022-2836': 5.4, // Journal of Molecular Biology
  '1543-8392': 5.4, // Molecular Pharmaceutics
  '2161-1653': 5.3, // ACS Macro Letters
  '2373-8227': 5.0, // ACS Infectious Diseases
  '1523-7052': 5.0, // Organic Letters
  '2589-0042': 5.0, // iScience
  '1520-510X': 4.9, // Inorganic Chemistry
  '1948-7185': 4.9, // The Journal of Physical Chemistry Letters
  '1520-4812': 4.8, // Bioconjugate Chemistry
  '2052-4129': 4.8, // Organic Chemistry Frontiers
  '1553-7358': 4.8, // PLOS Computational Biology
  '1520-5827': 4.7, // Langmuir
  '1364-548X': 4.6, // Chemical Communications
  '1547-5905': 4.5, // AIChE Journal
  '1618-2650': 4.5, // Analytical and Bioanalytical Chemistry
  '1098-6596': 4.5, // Antimicrobial Agents and Chemotherapy
  '2566-6223': 4.5, // Batteries & Supercaps
  '0010-4655': 4.5, // Computer Physics Communications
  '2633-0679': 4.4, // RSC Chemical Biology
  '2632-2153': 4.3, // Machine Learning: Science and Technology
  '1554-8937': 4.2, // ACS Chemical Biology
  '2044-4761': 4.2, // Catalysis Science & Technology
  '1520-5045': 4.2, // Industrial & Engineering Chemistry Research
  '1759-9962': 4.2, // Polymer Chemistry
  '1867-3899': 4.1, // ChemCatChem
  '0969-2126': 4.1, // Structure
  '2469-9969': 4.0, // Physical Review B
  '1615-4169': 3.9, // Advanced Synthesis & Catalysis
  '1364-5528': 3.9, // Analyst
  '0006-3495': 3.9, // Biophysical Journal
  '1520-6025': 3.9, // Journal of Natural Products
  '1520-586X': 3.9, // Organic Process Research & Development
  '1089-7690': 3.9, // The Journal of Chemical Physics
  '2628-9725': 3.8, // Chemistry – Methods
  '1521-3765': 3.7, // Chemistry – A European Journal
  '2976-8683': 3.7, // RSC Mechanochemistry
  '1932-7455': 3.6, // The Journal of Physical Chemistry C
  '2058-9689': 3.5, // Molecular Systems Design & Engineering
  '1520-6904': 3.5, // The Journal of Organic Chemistry
  '1520-5207': 3.5, // The Journal of Physical Chemistry B
  '1477-9234': 3.4, // Dalton Transactions
  '1093-3263': 3.4, // Journal of Molecular Graphics and Modelling
  '2475-9953': 3.4, // Physical Review Materials
  '2192-6506': 3.2, // ChemPlusChem
  '1861-471X': 3.2, // Chemistry – An Asian Journal
  '1096-987X': 3.2, // Journal of Computational Chemistry
  '1879-1123': 3.2, // Journal of the American Society for Mass Spectrometry
  '1463-9084': 3.2, // Physical Chemistry Chemical Physics
  '2191-1363': 3.1, // ChemistryOpen
  '1744-6848': 3.1, // Soft Matter
  '1520-5215': 3.1, // The Journal of Physical Chemistry A
  '1439-7633': 3.0, // ChemBioChem
  '2570-4206': 3.0, // ChemSystemsChem
  '2058-9883': 3.0, // Reaction Chemistry & Engineering
  '0378-3812': 2.9, // Fluid Phase Equilibria
  '1477-0539': 2.9, // Organic & Biomolecular Chemistry
  '1860-5397': 2.8, // Beilstein Journal of Organic Chemistry
  '1369-9261': 2.8, // New Journal of Chemistry
  '1520-4995': 2.7, // Biochemistry
  '1099-0690': 2.7, // European Journal of Organic Chemistry
  '1520-5134': 2.7, // Journal of Chemical & Engineering Data
  '2470-0053': 2.7, // Physical Review E
  '0005-2736': 2.5, // Biochimica et Biophysica Acta – Biomembranes
  '1520-6041': 2.5, // Organometallics
  '2365-6549': 2.3, // ChemistrySelect
  '1029-0435': 2.3, // Molecular Simulation
  '0040-4020': 2.3, // Tetrahedron
  '1522-2675': 2.1, // Helvetica Chimica Acta
  '1437-210X': 2.1, // Synthesis
  '0040-4039': 1.5, // Tetrahedron Letters
  '1437-2096': 1.4, // Synlett
};

export interface RankedJournal {
  issn: string;
  name: string;
  short: string;
  publisher: string;
  website: string;
  impact: number;
}

const ranked = ([issn, name, short, publisher, website]: ListedJournal): RankedJournal => ({ issn, name, short, publisher, website, impact: IMPACT[issn] });

/** All journals of the list, the one with the highest impact factor first */
export const RANKED: RankedJournal[] = JOURNALS.flatMap(({ journals }) => journals.map(ranked)).sort((a, b) => b.impact - a.impact || a.name.localeCompare(b.name));

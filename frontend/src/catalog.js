export const categories = [
  { id: "all", label: "Tümü" },
  { id: "electronics", label: "Elektronik" },
  { id: "home", label: "Ev ve Mutfak" },
  { id: "life", label: "Yaşam" },
];

export const products = [
  {
    id: "airpods-pro-2",
    name: "Apple AirPods Pro",
    variant: "2. nesil · USB-C",
    store: "Hepsiburada",
    category: "electronics",
    url: "https://www.hepsiburada.com/apple-airpods-pro-2-nesil-magsafe-sarj-kutusu-usb-c-mtjv3tu-a-pm-HBC00004XM0O7",
  },
  {
    id: "philips-airfryer",
    name: "Philips Premium Airfryer XXL",
    variant: "HD9650/90",
    store: "Trendyol",
    category: "home",
    url: "https://www.trendyol.com/philips/premium-airfryer-xxl-rapid-air-teknolojisi-7-2-lt-1-4-kg-fat-removal-teknolojisi-hd9650-90-p-14262809",
  },
  {
    id: "anthelios-uvmune",
    name: "La Roche-Posay Anthelios UVMune 400",
    variant: "SPF50+ · 50 ml",
    store: "Trendyol",
    category: "life",
    url: "https://www.trendyol.com/la-roche-posay/anthelios-uvmune-400-invisible-fluid-tum-cilt-tipleri-icin-yuksek-koruma-spf50-yuz-gunes-kremi-50ml-p-5770567",
  },
  {
    id: "lego-classic",
    name: "LEGO Classic Büyük Boy Yaratıcı Yapım Kutusu",
    variant: "10698",
    store: "Toyzz Shop",
    category: "life",
    url: "https://www.toyzzshop.com/lego-classic-yaratici-yapim-kutusu-10698",
  },
  {
    id: "logitech-mx-master-3s",
    name: "Logitech MX Master 3S",
    variant: "Kablosuz mouse",
    store: "Amazon.com.tr",
    category: "electronics",
    url: "https://www.amazon.com.tr/Logitech-Performans-Kablosuz-Ergonomik-Bluetooth/dp/B07W5JKHFZ",
  },
  {
    id: "arzum-okka-minio",
    name: "Arzum Okka Minio",
    variant: "Türk kahvesi makinesi",
    store: "Arzum",
    category: "home",
    url: "https://www.arzum.com.tr/minio-turk-kahmaksorgul-2peu",
  },
  {
    id: "royal-canin-sterilised",
    name: "Royal Canin Sterilised 37",
    variant: "Kedi maması · 2 kg",
    store: "Petlebi",
    category: "life",
    url: "https://www.petlebi.com/kedi-urunleri/royal-canin-sterilised-37-kisirlastirilmis-kedi-mamasi-2kg.html",
  },
  {
    id: "sony-dualsense",
    name: "Sony DualSense",
    variant: "PS5 oyun kolu · Beyaz",
    store: "MediaMarkt",
    category: "electronics",
    url: "https://www.mediamarkt.com.tr/tr/product/_sony-playstation-5-dualsense-controller-ios-kablolu-ve-kablosuz-oyun-kolu-beyaz-153347180.html",
  },
  {
    id: "stanley-classic",
    name: "Stanley Classic Termos",
    variant: "1 L · Yeşil",
    store: "Hepsiburada",
    category: "home",
    url: "https://www.hepsiburada.com/stanley-classic-termos-1-l-yesil-pm-HBC00006Q7YW3",
  },
  {
    id: "atomik-aliskanliklar",
    name: "Atomik Alışkanlıklar",
    variant: "James Clear",
    store: "Kitapyurdu",
    category: "life",
    url: "https://www.kitapyurdu.com/kitap/atomik-aliskanliklar/540793.html",
  },
  {
    id: "xiaomi-vacuum-s10t",
    name: "Xiaomi Mi Robot Vacuum",
    variant: "S10T",
    store: "Hepsiburada",
    category: "home",
    url: "https://www.hepsiburada.com/xiaomi-mi-robot-vacuum-s10t-8000pa-akilli-robot-supurge-pm-HBC000034F8D5",
  },
  {
    id: "domyos-yoga-mati",
    name: "Domyos Yoga Matı",
    variant: "5 mm · Kahverengi",
    store: "Decathlon",
    category: "life",
    url: "https://www.decathlon.com.tr/p/yoga-mati-5-mm-kahverengi/_/R-p-360462",
  },
  {
    id: "oral-b-pro-3-3500",
    name: "Oral-B Pro 3 3500",
    variant: "Şarjlı diş fırçası",
    store: "Amazon.com.tr",
    category: "life",
    url: "https://www.amazon.com.tr/Oral-B-Pro3-3500-Edilebilir-F%C4%B1r%C3%A7as%C4%B1-Hediyeli/dp/B09DGPF71X",
  },
  {
    id: "tefal-xl-force",
    name: "Tefal Titanyum 2X XL Force",
    variant: "Tava · 28 cm",
    store: "Trendyol",
    category: "home",
    url: "https://www.trendyol.com/tefal/c38506-titanyum-2x-xl-force-tava-28-cm-p-102321755",
  },
  {
    id: "jbl-flip-6",
    name: "JBL Flip 6",
    variant: "Bluetooth hoparlör · Siyah",
    store: "Vatan Bilgisayar",
    category: "electronics",
    url: "https://www.vatanbilgisayar.com/jbl-flip6-bluetooth-hoparlor-siyah.html",
  },
];

function searchText(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ı", "i")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

export function filterProducts(query = "", category = "all") {
  const terms = searchText(query).split(" ");

  return products.filter((product) => {
    if (category !== "all" && product.category !== category) return false;
    const searchable = searchText(`${product.name} ${product.variant} ${product.store}`);
    return terms.every((term) => searchable.includes(term));
  });
}

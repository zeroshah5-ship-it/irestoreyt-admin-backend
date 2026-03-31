const rankData = [
    {
        "id": 1,
        "name": "Grandmaster/Star",
        "price": "25.80",
        "category": "Rank/Star",
        "images": ["https://irestoreyt.in/ranks/grandmaster.png"]
    },
    {
        "id": 2,
        "name": "Epic/Star",
        "price": "36.13",
        "category": "Rank/Star",
        "images": ["https://irestoreyt.in/ranks/epic.png"]
    },
    {
        "id": 3,
        "name": "Legend/Star",
        "price": "43.87",
        "category": "Rank/Star",
        "images": ["https://irestoreyt.in/ranks/legend.png"]
    },
    {
        "id": 4,
        "name": "Mythic/Star",
        "price": "103.22",
        "category": "Rank/Star",
        "images": ["https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 5,
        "name": "Mythic Honor/Star",
        "price": "129.02",
        "category": "Rank/Star",
        "images": ["https://irestoreyt.in/ranks/mythical_honor.webp"]
    },
    {
        "id": 6,
        "name": "Mythic Glory/Star",
        "price": "154.82",
        "category": "Rank/Star",
        "images": ["https://irestoreyt.in/ranks/mythical_glory.png"]
    },
    {
        "id": 7,
        "name": "Mythic Immortal/Star",
        "price": "165.14",
        "category": "Rank/Star",
        "images": ["https://irestoreyt.in/ranks/mythical_immortal.png"]
    },
    {
        "id": 8,
        "name": "Open Grading (Auto Star 15)",
        "price": "1083.76",
        "category": "Rank/Star",
        "images": ["https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 9,
        "name": "5 Star Mythic Immortal",
        "price": "825.72",
        "category": "5 Star Promo",
        "images": ["https://irestoreyt.in/ranks/mythical_immortal.png"]
    },
    {
        "id": 10,
        "name": "Grandmaster V - Epic V",
        "price": "609.62",
        "category": "Grand Master Package",
        "images": ["https://irestoreyt.in/ranks/grandmaster.png", "https://irestoreyt.in/ranks/epic.png"]
    },
    {
        "id": 11,
        "name": "Grandmaster V - Legend V",
        "price": "1585.00",
        "category": "Grand Master Package",
        "images": ["https://irestoreyt.in/ranks/grandmaster.png", "https://irestoreyt.in/ranks/legend.png"]
    },
    {
        "id": 12,
        "name": "Grandmaster I - Mythic",
        "price": "2194.62",
        "category": "Grand Master Package",
        "images": ["https://irestoreyt.in/ranks/grandmaster.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 13,
        "name": "Grandmaster II - Mythic",
        "price": "2316.55",
        "category": "Grand Master Package",
        "images": ["https://irestoreyt.in/ranks/grandmaster.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 14,
        "name": "Grandmaster III - Mythic",
        "price": "2438.47",
        "category": "Grand Master Package",
        "images": ["https://irestoreyt.in/ranks/grandmaster.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 15,
        "name": "Grandmaster IV - Mythic",
        "price": "2560.39",
        "category": "Grand Master Package",
        "images": ["https://irestoreyt.in/ranks/grandmaster.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 16,
        "name": "Grandmaster V - Mythic",
        "price": "2682.32",
        "category": "Grand Master Package",
        "images": ["https://irestoreyt.in/ranks/grandmaster.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 17,
        "name": "Epic V - Legend V",
        "price": "903.14",
        "category": "Epic Package",
        "images": ["https://irestoreyt.in/ranks/epic.png", "https://irestoreyt.in/ranks/legend.png"]
    },
    {
        "id": 18,
        "name": "Epic I - Mythic",
        "price": "1277.29",
        "category": "Epic Package",
        "images": ["https://irestoreyt.in/ranks/epic.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 19,
        "name": "Epic II - Mythic",
        "price": "1457.92",
        "category": "Epic Package",
        "images": ["https://irestoreyt.in/ranks/epic.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 20,
        "name": "Epic III - Mythic",
        "price": "1638.55",
        "category": "Epic Package",
        "images": ["https://irestoreyt.in/ranks/epic.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 21,
        "name": "Epic IV - Mythic",
        "price": "1819.17",
        "category": "Epic Package",
        "images": ["https://irestoreyt.in/ranks/epic.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 22,
        "name": "Epic V - Mythic",
        "price": "1999.80",
        "category": "Epic Package",
        "images": ["https://irestoreyt.in/ranks/epic.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 23,
        "name": "Legend III - Mythic",
        "price": "658.00",
        "category": "Legend Package",
        "images": ["https://irestoreyt.in/ranks/legend.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 24,
        "name": "Legend IV - Mythic",
        "price": "877.33",
        "category": "Legend Package",
        "images": ["https://irestoreyt.in/ranks/legend.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 25,
        "name": "Legend V - Mythic",
        "price": "1096.67",
        "category": "Legend Package",
        "images": ["https://irestoreyt.in/ranks/legend.png", "https://irestoreyt.in/ranks/mythic.png"]
    },
    {
        "id": 26,
        "name": "Legend V - Mythic Honor 25",
        "price": "3212.59",
        "category": "Legend Package",
        "images": ["https://irestoreyt.in/ranks/legend.png", "https://irestoreyt.in/ranks/mythical_honor.webp"]
    },
    {
        "id": 27,
        "name": "Legend V - Mythic Glory 50",
        "price": "6438.07",
        "category": "Legend Package",
        "images": ["https://irestoreyt.in/ranks/legend.png", "https://irestoreyt.in/ranks/mythical_glory.png"]
    },
    {
        "id": 28,
        "name": "Legend V - Mythic Immortal 100",
        "price": "14179.24",
        "category": "Legend Package",
        "images": ["https://irestoreyt.in/ranks/legend.png", "https://irestoreyt.in/ranks/mythical_immortal.png"]
    },
    {
        "id": 29,
        "name": "Mythic Grading 0/10 - Mythic Honor 25",
        "price": "2118.50",
        "category": "Mythic Package",
        "images": ["https://irestoreyt.in/ranks/mythic.png", "https://irestoreyt.in/ranks/mythical_honor.webp"]
    },
    {
        "id": 30,
        "name": "Mythic Grading 0/10 - Mythic Glory 50",
        "price": "5341.41",
        "category": "Mythic Package",
        "images": ["https://irestoreyt.in/ranks/mythic.png", "https://irestoreyt.in/ranks/mythical_glory.png"]
    },
    {
        "id": 31,
        "name": "Mythic Grading 0/10 - Mythic Immortal 100",
        "price": "13082.58",
        "category": "Mythic Package",
        "images": ["https://irestoreyt.in/ranks/mythic.png", "https://irestoreyt.in/ranks/mythical_immortal.png"]
    },
    {
        "id": 32,
        "name": "Mythic Honor 25 - Mythic Glory 50",
        "price": "3225.49",
        "category": "Mythic Honor Package",
        "images": ["https://irestoreyt.in/ranks/mythical_honor.webp", "https://irestoreyt.in/ranks/mythical_glory.png"]
    },
    {
        "id": 33,
        "name": "Mythic Honor 25 - Mythic Immortal 100",
        "price": "10966.66",
        "category": "Mythic Honor Package",
        "images": ["https://irestoreyt.in/ranks/mythical_honor.webp", "https://irestoreyt.in/ranks/mythical_immortal.png"]
    },
    {
        "id": 34,
        "name": "Mythic Glory 50 - Mythic Immortal 100",
        "price": "7741.17",
        "category": "Mythic Glory Package",
        "images": ["https://irestoreyt.in/ranks/mythical_honor.webp", "https://irestoreyt.in/ranks/mythical_immortal.png"]
    }
]

module.exports = rankData;
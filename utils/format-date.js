const formatDate = (isoDate, includeTime = true) => {
    const date = new Date(isoDate);

    const options = {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    };

    if (includeTime) {
        Object.assign(options, {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
        });
    }

    return date.toLocaleString('en-IN', options);
}

module.exports = formatDate;